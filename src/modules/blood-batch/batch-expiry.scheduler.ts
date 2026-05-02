import { Injectable, Logger } from '@nestjs/common';
import { BatchStatus, NotificationType, StockAction, UserRole } from '@prisma/client';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EmailService } from '../../common/email/email.service';
import { NotificationService } from '../notification/notification.service';
import { ConfigService } from '@nestjs/config';

/**
 * Automated blood batch expiry alert scheduler.
 *
 * Runs on a cron schedule to:
 * 1. Find batches expiring within the configured window (default: 48 hours)
 * 2. Send in-app notifications + emails to branch staff
 * 3. Auto-expire batches whose expiry date has passed
 */
@Injectable()
export class BatchExpiryScheduler {
  private readonly logger = new Logger(BatchExpiryScheduler.name);
  private readonly expiryWarningHours: number;
  private readonly frontendUrl: string;
  private readonly systemActorId?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly notificationService: NotificationService,
    private readonly configService: ConfigService,
  ) {
    this.expiryWarningHours = Math.max(
      1,
      Number(this.configService.get<string>('BATCH_EXPIRY_WARNING_HOURS') ?? '48'),
    );
    this.frontendUrl =
      this.configService.get<string>('FRONTEND_URL') ?? 'http://localhost:4000';
    this.systemActorId = this.configService.get<string>(
      'BATCH_EXPIRY_SYSTEM_USER_ID',
    );
  }

  /**
   * Run every 6 hours to check for expiring batches.
   */
  @Cron(CronExpression.EVERY_6_HOURS)
  async handleExpiryCheck(): Promise<void> {
    this.logger.log('Running batch expiry check...');
    await this.checkAndNotifyExpiringBatches();
    await this.autoExpireBatches();
  }

  /**
   * Manually trigger the expiry check (for testing or admin action).
   */
  async runManualCheck(): Promise<{
    notified: number;
    autoExpired: number;
  }> {
    const notified = await this.checkAndNotifyExpiringBatches();
    const autoExpired = await this.autoExpireBatches();
    return { notified, autoExpired };
  }

  /**
   * Find batches expiring within the warning window and notify branch staff.
   */
  private async checkAndNotifyExpiringBatches(): Promise<number> {
    const warningCutoff = new Date(
      Date.now() + this.expiryWarningHours * 60 * 60 * 1000,
    );
    const now = new Date();

    // Find batches that are expiring soon but not yet expired
    const expiringBatches = await this.prisma.bloodBatch.findMany({
      where: {
        status: { in: [BatchStatus.AVAILABLE, BatchStatus.RESERVED] },
        expiresAt: {
          gt: now,
          lte: warningCutoff,
        },
      },
      include: {
        branch: {
          select: {
            id: true,
            name: true,
            division: true,
            district: true,
          },
        },
      },
    });

    if (expiringBatches.length === 0) {
      this.logger.debug('No batches expiring within the warning window.');
      return 0;
    }

    this.logger.warn(
      `Found ${expiringBatches.length} batch(es) expiring within ${this.expiryWarningHours} hours.`,
    );

    // Group batches by branch for efficient notification
    const batchesByBranch = new Map<
      string,
      {
        branchName: string;
        batches: typeof expiringBatches;
      }
    >();

    for (const batch of expiringBatches) {
      const existing = batchesByBranch.get(batch.branchId);
      if (existing) {
        existing.batches.push(batch);
      } else {
        batchesByBranch.set(batch.branchId, {
          branchName: batch.branch.name,
          batches: [batch],
        });
      }
    }

    let notifiedCount = 0;

    for (const [branchId, group] of batchesByBranch) {
      // Find branch staff and managers to notify
      const staff = await this.prisma.branchMember.findMany({
        where: {
          branchId,
          role: { in: ['MANAGER', 'STAFF'] },
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              profile: {
                select: { name: true },
              },
            },
          },
        },
      });

      const batchSummary = group.batches.map((b) => ({
        bloodGroup: b.bloodGroup,
        units: b.units - b.unitsUsed,
        expiresAt: b.expiresAt.toISOString(),
        batchId: b.id,
      }));

      for (const member of staff) {
        const userName = member.user.profile?.name ?? 'Staff';

        // In-app notification
        try {
          await this.notificationService.create({
            userId: member.user.id,
            title: '⚠️ Blood Batch Expiry Alert',
            body: `${group.batches.length} batch(es) at ${group.branchName} are expiring within ${this.expiryWarningHours} hours. Please take action.`,
            type: NotificationType.SYSTEM,
            data: {
              branchId,
              expiringBatches: batchSummary,
              action: 'batch_expiry_alert',
            } as unknown as Record<string, unknown>,
          });
        } catch (error) {
          this.logger.warn(
            `Failed to send notification to user ${member.user.id}: ${error}`,
          );
        }

        // Email notification
        if (member.user.email) {
          try {
            await this.emailService.sendBatchExpiryAlert({
              to: member.user.email,
              branchName: group.branchName,
              batches: batchSummary,
              frontendUrl: this.frontendUrl,
            });
          } catch (error) {
            this.logger.warn(
              `Failed to send expiry email to ${member.user.email}: ${error}`,
            );
          }
        }

        notifiedCount++;
      }
    }

    this.logger.log(
      `Sent ${notifiedCount} expiry notifications for ${expiringBatches.length} batches across ${batchesByBranch.size} branch(es).`,
    );

    return notifiedCount;
  }

  /**
   * Auto-expire batches whose expiry date has passed.
   */
  private async autoExpireBatches(): Promise<number> {
    const now = new Date();

    const expirableBatches = await this.prisma.bloodBatch.findMany({
      where: {
        status: { in: [BatchStatus.AVAILABLE, BatchStatus.RESERVED] },
        expiresAt: { lte: now },
      },
      select: {
        id: true,
        branchId: true,
        bloodGroup: true,
        units: true,
        unitsUsed: true,
      },
    });

    if (expirableBatches.length === 0) {
      return 0;
    }

    const result = await this.prisma.bloodBatch.updateMany({
      where: {
        id: { in: expirableBatches.map((batch) => batch.id) },
      },
      data: {
        status: BatchStatus.EXPIRED,
      },
    });

    if (result.count > 0) {
      this.logger.log(`Auto-expired ${result.count} batch(es).`);

      const performedBy = await this.resolveSystemActorId();

      for (const batch of expirableBatches) {
        const remainingUnits = batch.units - batch.unitsUsed;
        if (remainingUnits > 0) {
          try {
            if (performedBy) {
              await this.prisma.stockLog.create({
                data: {
                  branchId: batch.branchId,
                  bloodGroup: batch.bloodGroup,
                  units: -remainingUnits,
                  action: StockAction.EXPIRED,
                  referenceId: batch.id,
                  performedBy,
                  notes: `Auto-expired batch. ${remainingUnits} units removed from inventory.`,
                },
              });
            }

            // Decrement inventory
            const inventory = await this.prisma.bloodInventory.findFirst({
              where: {
                branchId: batch.branchId,
                bloodGroup: batch.bloodGroup,
              },
              select: { id: true, units: true },
            });

            if (inventory && inventory.units >= remainingUnits) {
              await this.prisma.bloodInventory.update({
                where: { id: inventory.id },
                data: { units: { decrement: remainingUnits } },
              });
            }
          } catch (error) {
            this.logger.error(
              `Failed to update inventory for expired batch ${batch.id}: ${error}`,
            );
          }
        }
      }
    }

    return result.count;
  }

  private async resolveSystemActorId(): Promise<string | null> {
    if (this.systemActorId) {
      const configuredUser = await this.prisma.user.findUnique({
        where: { id: this.systemActorId },
        select: { id: true },
      });

      if (configuredUser) {
        return configuredUser.id;
      }

      this.logger.warn(
        `BATCH_EXPIRY_SYSTEM_USER_ID=${this.systemActorId} was not found; falling back to an admin user for stock logs.`,
      );
    }

    const admin = await this.prisma.user.findFirst({
      where: {
        role: {
          in: [UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF],
        },
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    if (!admin) {
      this.logger.warn(
        'No admin user available for batch expiry stock logs; inventory was updated without stock log rows.',
      );
      return null;
    }

    return admin.id;
  }
}
