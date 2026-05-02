import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import IORedis from 'ioredis';
import { Job, Queue, Worker } from 'bullmq';
import { AiUrgencyService } from '../ai-urgency/ai-urgency.service';
import { AlertService } from '../alert/alert.service';
import {
  AlertDispatchTier,
  AlertDispatchJobData,
  JOB_NAMES,
  JOB_QUEUE_NAMES,
  UrgencyScoreJobData,
} from './jobs.constants';

type QueueMode = 'queued' | 'inline' | 'skipped';

type QueueHealthCounts = {
  waiting: number;
  active: number;
  delayed: number;
  completed: number;
  failed: number;
  paused: number;
};

type JobsHealthSnapshot = {
  asyncEnabled: boolean;
  redisConnected: boolean;
  workers: {
    urgency: boolean;
    alert: boolean;
  };
  queues: {
    urgency: QueueHealthCounts | null;
    alert: QueueHealthCounts | null;
  };
};

const TIER2_DELAY_MS = 15 * 60 * 1000;

const SYSTEM_ACTOR = {
  sub: 'system:jobs',
  email: 'jobs@bloodflow.local',
  role: UserRole.SUPER_ADMIN,
};

@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);

  private connection: IORedis | null = null;
  private urgencyQueue: Queue<UrgencyScoreJobData> | null = null;
  private alertQueue: Queue<AlertDispatchJobData> | null = null;
  private urgencyWorker: Worker<UrgencyScoreJobData> | null = null;
  private alertWorker: Worker<AlertDispatchJobData> | null = null;
  private asyncEnabled = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly aiUrgencyService: AiUrgencyService,
    private readonly alertService: AlertService,
  ) {}

  async onModuleInit(): Promise<void> {
    const forceSync = this.configService.get<string>('JOBS_FORCE_SYNC') === 'true';
    const redisUrl = this.configService.get<string>('REDIS_URL');

    if (forceSync || !redisUrl) {
      this.asyncEnabled = false;
      this.logger.warn(
        'Async jobs disabled (missing REDIS_URL or JOBS_FORCE_SYNC=true). Using inline execution.',
      );
      return;
    }

    try {
      this.connection = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
        lazyConnect: true,
        connectTimeout: 5000,
      });

      // Prevent unhandled redis errors from crashing the process.
      this.connection.on('error', (error: unknown) => {
        this.logger.warn(
          `Redis connection error: ${error instanceof Error ? error.message : String(error)}`,
        );
      });

      await this.connection.connect();
      await this.connection.ping();

      this.urgencyQueue = new Queue<UrgencyScoreJobData>(JOB_QUEUE_NAMES.URGENCY, {
        connection: this.connection,
      });
      this.alertQueue = new Queue<AlertDispatchJobData>(JOB_QUEUE_NAMES.ALERT, {
        connection: this.connection,
      });

      this.urgencyWorker = new Worker<UrgencyScoreJobData>(
        JOB_QUEUE_NAMES.URGENCY,
        async (job: Job<UrgencyScoreJobData>) => {
          await this.runUrgency(job.data.requestId);
        },
        {
          connection: this.connection,
          concurrency: 4,
        },
      );

      this.alertWorker = new Worker<AlertDispatchJobData>(
        JOB_QUEUE_NAMES.ALERT,
        async (job: Job<AlertDispatchJobData>) => {
          await this.runAlert(job.data.requestId, job.data.force, job.data.tier);
        },
        {
          connection: this.connection,
          concurrency: 4,
        },
      );

      this.asyncEnabled = true;
      this.logger.log('BullMQ workers started for urgency + alert queues.');
    } catch (error) {
      this.logger.warn(
        `Async jobs disabled (Redis unavailable). Using inline execution. Details: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      await this.cleanupAsyncResources();
      this.asyncEnabled = false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.cleanupAsyncResources();
  }

  async enqueueUrgencyScore(requestId: string): Promise<QueueMode> {
    if (this.asyncEnabled && this.urgencyQueue) {
      try {
        await this.urgencyQueue.add(
          JOB_NAMES.URGENCY_SCORE,
          { requestId },
          {
            jobId: `urgency:${requestId}`,
            removeOnComplete: true,
            removeOnFail: 100,
            attempts: 3,
            backoff: {
              type: 'exponential',
              delay: 1500,
            },
          },
        );
        return 'queued';
      } catch (error) {
        if (this.isDuplicateJobError(error)) {
          return 'queued';
        }
        this.logger.error(
          `Failed to enqueue urgency job for request ${requestId}. Falling back inline.`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    await this.runUrgency(requestId);
    return this.asyncEnabled ? 'skipped' : 'inline';
  }

  async enqueueAlertDispatch(
    requestId: string,
    force = false,
    tier: AlertDispatchTier = 'tier1',
  ): Promise<QueueMode> {
    if (this.asyncEnabled && this.alertQueue) {
      try {
        await this.alertQueue.add(
          JOB_NAMES.ALERT_DISPATCH,
          { requestId, force, tier },
          {
            jobId: force
              ? `alert:${tier}:force:${requestId}:${Date.now()}`
              : `alert:${tier}:${requestId}`,
            removeOnComplete: true,
            removeOnFail: 100,
            attempts: 3,
            backoff: {
              type: 'exponential',
              delay: 1500,
            },
          },
        );

        if (tier === 'tier1' && !force) {
          await this.enqueueTier2Delayed(requestId);
        }

        return 'queued';
      } catch (error) {
        if (this.isDuplicateJobError(error)) {
          if (tier === 'tier1' && !force) {
            await this.enqueueTier2Delayed(requestId);
          }
          return 'queued';
        }
        this.logger.error(
          `Failed to enqueue alert job for request ${requestId}. Falling back inline.`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    await this.runAlert(requestId, force, tier);
    return this.asyncEnabled ? 'skipped' : 'inline';
  }

  async getHealthSnapshot(): Promise<JobsHealthSnapshot> {
    const redisConnected = this.connection?.status === 'ready';
    const urgencyCounts = this.urgencyQueue
      ? await this.readQueueCounts(this.urgencyQueue)
      : null;
    const alertCounts = this.alertQueue
      ? await this.readQueueCounts(this.alertQueue)
      : null;

    return {
      asyncEnabled: this.asyncEnabled,
      redisConnected,
      workers: {
        urgency: Boolean(this.urgencyWorker),
        alert: Boolean(this.alertWorker),
      },
      queues: {
        urgency: urgencyCounts,
        alert: alertCounts,
      },
    };
  }

  private async enqueueTier2Delayed(requestId: string): Promise<void> {
    if (!this.alertQueue) {
      return;
    }

    try {
      await this.alertQueue.add(
        JOB_NAMES.ALERT_DISPATCH,
        {
          requestId,
          force: false,
          tier: 'tier2',
        },
        {
          jobId: `alert:tier2:${requestId}`,
          delay: TIER2_DELAY_MS,
          removeOnComplete: true,
          removeOnFail: 100,
          attempts: 2,
          backoff: {
            type: 'exponential',
            delay: 2_000,
          },
        },
      );
    } catch (error) {
      if (this.isDuplicateJobError(error)) {
        return;
      }

      this.logger.error(
        `Failed to schedule delayed tier2 alert for request ${requestId}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async runUrgency(requestId: string): Promise<void> {
    try {
      await this.aiUrgencyService.scoreAndPersist(requestId, SYSTEM_ACTOR);
    } catch (error) {
      this.logger.error(
        `Urgency scoring failed for request ${requestId}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async runAlert(
    requestId: string,
    force: boolean,
    tier: AlertDispatchTier,
  ): Promise<void> {
    try {
      await this.alertService.dispatchForRequest(requestId, SYSTEM_ACTOR, {
        force,
        tier,
      });
    } catch (error) {
      // Duplicate or stale dispatch attempts should not fail the worker loop.
      if (
        error instanceof Error &&
        /already dispatched|Cannot dispatch alerts for request in/i.test(error.message)
      ) {
        this.logger.warn(
          `Alert dispatch skipped for request ${requestId}: ${error.message}`,
        );
        return;
      }

      this.logger.error(
        `Alert dispatch failed for request ${requestId}.`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private isDuplicateJobError(error: unknown): boolean {
    return (
      error instanceof Error &&
      /job id already exists|job is already waiting/i.test(error.message)
    );
  }

  private async readQueueCounts(
    queue: Queue<UrgencyScoreJobData> | Queue<AlertDispatchJobData>,
  ): Promise<QueueHealthCounts | null> {
    try {
      const counts = await queue.getJobCounts(
        'waiting',
        'active',
        'delayed',
        'completed',
        'failed',
        'paused',
      );

      return {
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        completed: counts.completed ?? 0,
        failed: counts.failed ?? 0,
        paused: counts.paused ?? 0,
      };
    } catch {
      return null;
    }
  }

  private async cleanupAsyncResources(): Promise<void> {
    await this.urgencyWorker?.close();
    await this.alertWorker?.close();
    await this.urgencyQueue?.close();
    await this.alertQueue?.close();
    await this.connection?.quit();

    this.urgencyWorker = null;
    this.alertWorker = null;
    this.urgencyQueue = null;
    this.alertQueue = null;
    this.connection = null;
  }
}
