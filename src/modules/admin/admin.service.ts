import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BranchVerificationStatus,
  BloodRequestStatus,
  ModerationActionType,
  ModerationTargetType,
  ModerationFlagStatus,
  ReportStatus,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RuntimeSettingsService } from '../../common/runtime-settings/runtime-settings.service';
import { JobsService } from '../jobs/jobs.service';
import { UpdateAdminSettingsDto } from './dto/update-admin-settings.dto';

type OverviewActivity = {
  id: string;
  at: string;
  label: string;
  message: string;
  tone: 'success' | 'warning' | 'danger' | 'info';
  source: 'moderation_action' | 'report' | 'branch';
};

type ActivitySourceRows = {
  actions: Array<{
    id: string;
    actionType: ModerationActionType;
    targetType: ModerationTargetType;
    targetId: string;
    createdAt: Date;
    performedBy: {
      slug: string;
      profile: { name: string } | null;
    };
  }>;
  reports: Array<{
    id: string;
    targetType: ModerationTargetType;
    targetId: string;
    status: ReportStatus;
    createdAt: Date;
    reporter: {
      slug: string;
      profile: { name: string } | null;
    };
  }>;
  branches: Array<{
    id: string;
    name: string;
    division: string;
    district: string;
    isActive: boolean;
    verificationStatus: BranchVerificationStatus;
    createdAt: Date;
  }>;
};

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly runtimeSettingsService: RuntimeSettingsService,
    private readonly jobsService: JobsService,
  ) {}

  async getOverview() {
    const [totalDonors, activeRequests, allBranches, recentActions, recentReports] =
      await Promise.all([
        this.prisma.user.count({
          where: {
            role: UserRole.DONOR,
          },
        }),
        this.prisma.bloodRequest.count({
          where: {
            status: BloodRequestStatus.ACTIVE,
          },
        }),
        this.prisma.branch.findMany({
          orderBy: [{ createdAt: 'desc' }],
          select: {
            id: true,
            name: true,
            division: true,
            district: true,
            isActive: true,
            verificationStatus: true,
            createdAt: true,
          },
        }),
        this.prisma.moderationAction.findMany({
          orderBy: [{ createdAt: 'desc' }],
          take: 10,
          select: {
            id: true,
            actionType: true,
            targetType: true,
            targetId: true,
            createdAt: true,
            performedBy: {
              select: {
                slug: true,
                profile: {
                  select: {
                    name: true,
                  },
                },
              },
            },
          },
        }),
        this.prisma.report.findMany({
          orderBy: [{ createdAt: 'desc' }],
          take: 10,
          select: {
            id: true,
            targetType: true,
            targetId: true,
            status: true,
            createdAt: true,
            reporter: {
              select: {
                slug: true,
                profile: {
                  select: {
                    name: true,
                  },
                },
              },
            },
          },
        }),
      ]);

    const verifiedBranches = allBranches.filter(
      (item) =>
        item.isActive &&
        item.verificationStatus === BranchVerificationStatus.APPROVED,
    ).length;
    const pendingVerifications = allBranches.filter(
      (item) => item.verificationStatus === BranchVerificationStatus.PENDING,
    ).length;
    const pendingBranches = allBranches
      .filter((item) => item.verificationStatus === BranchVerificationStatus.PENDING)
      .slice(0, 5);
    const activities = this.composeActivityItems(
      {
        actions: recentActions,
        reports: recentReports,
        branches: allBranches.slice(0, 10),
      },
      10,
    );

    return {
      stats: {
        totalDonors,
        activeRequests,
        verifiedBranches,
        pendingVerifications,
      },
      pendingBranches: pendingBranches.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
      })),
      activities,
    };
  }

  async getAnalytics(days: number) {
    const safeDays = Math.min(Math.max(days, 1), 90);
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (safeDays - 1));

    const [
      totalActiveDonors,
      fulfilledRequests,
      windowRequestTotal,
      verifiedHubs,
      totalBranches,
      openModerationFlags,
      inReviewModerationFlags,
    ] =
      await Promise.all([
        this.prisma.user.count({
          where: {
            role: UserRole.DONOR,
            isActive: true,
            isBanned: false,
          },
        }),
        this.prisma.bloodRequest.findMany({
          where: {
            status: BloodRequestStatus.FULFILLED,
            createdAt: {
              gte: start,
            },
          },
          select: {
            id: true,
            createdAt: true,
          },
        }),
        this.prisma.bloodRequest.count({
          where: {
            createdAt: {
              gte: start,
            },
          },
        }),
        this.prisma.branch.count({
          where: {
            isActive: true,
            verificationStatus: BranchVerificationStatus.APPROVED,
          },
        }),
        this.prisma.branch.count(),
        this.prisma.moderationFlag.count({
          where: {
            status: ModerationFlagStatus.OPEN,
          },
        }),
        this.prisma.moderationFlag.count({
          where: {
            status: ModerationFlagStatus.IN_REVIEW,
          },
        }),
      ]);

    const volumeByDate = new Map<string, number>();
    for (let i = 0; i < safeDays; i += 1) {
      const day = new Date(start);
      day.setDate(start.getDate() + i);
      volumeByDate.set(day.toISOString().slice(0, 10), 0);
    }

    for (const request of fulfilledRequests) {
      const key = request.createdAt.toISOString().slice(0, 10);
      volumeByDate.set(key, (volumeByDate.get(key) ?? 0) + 1);
    }

    const branchCoveragePercent =
      totalBranches > 0 ? Math.round((verifiedHubs / totalBranches) * 100) : 0;
    const moderationQueueTotal = openModerationFlags + inReviewModerationFlags;
    const moderationLoadPercent =
      moderationQueueTotal > 0
        ? Math.min(100, Math.round((openModerationFlags / moderationQueueTotal) * 100))
        : 0;
    const fulfillmentRatePercent =
      windowRequestTotal > 0
        ? Math.min(
            100,
            Math.round((fulfilledRequests.length / windowRequestTotal) * 100),
          )
        : 0;

    return {
      cards: {
        totalActiveDonors,
        requestsFulfilled: fulfilledRequests.length,
        verifiedHubs,
        openModerationFlags,
      },
      pipeline: {
        branchCoveragePercent,
        moderationLoadPercent,
        fulfillmentRatePercent,
        totals: {
          totalBranches,
          moderationQueueTotal,
          windowRequestTotal,
        },
      },
      donationVolume: Array.from(volumeByDate.entries()).map(([date, count]) => ({
        date,
        count,
      })),
      window: {
        days: safeDays,
        start: start.toISOString(),
        end: now.toISOString(),
      },
    };
  }

  async getDeepHealth() {
    let dbStatus: 'ok' | 'down' = 'ok';

    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      dbStatus = 'down';
    }

    const redisUrl = this.configService.get<string>('REDIS_URL');
    const forceSync = this.configService.get<string>('JOBS_FORCE_SYNC') === 'true';
    const jobsRuntime = await this.jobsService.getHealthSnapshot();
    const memory = process.memoryUsage();

    const status = dbStatus === 'ok' ? 'ok' : 'degraded';

    return {
      service: 'bloodflow-api',
      status,
      now: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: {
        status: dbStatus,
      },
      jobs: {
        mode: forceSync ? 'inline' : redisUrl ? 'queued_or_inline_fallback' : 'inline',
        redisConfigured: Boolean(redisUrl),
        forceSync,
        runtime: jobsRuntime,
      },
      runtime: {
        nodeVersion: process.version,
        memory: {
          rss: memory.rss,
          heapUsed: memory.heapUsed,
          heapTotal: memory.heapTotal,
        },
      },
    };
  }

  async getActivityFeed(page: number, limit: number) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const skip = (safePage - 1) * safeLimit;
    const prefetch = Math.min(400, safeLimit * safePage * 4);

    const [actions, reports, branches] = await Promise.all([
      this.prisma.moderationAction.findMany({
        orderBy: [{ createdAt: 'desc' }],
        take: prefetch,
        select: {
          id: true,
          actionType: true,
          targetType: true,
          targetId: true,
          createdAt: true,
          performedBy: {
            select: {
              slug: true,
              profile: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.report.findMany({
        orderBy: [{ createdAt: 'desc' }],
        take: prefetch,
        select: {
          id: true,
          targetType: true,
          targetId: true,
          status: true,
          createdAt: true,
          reporter: {
            select: {
              slug: true,
              profile: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.branch.findMany({
        orderBy: [{ createdAt: 'desc' }],
        take: prefetch,
        select: {
          id: true,
          name: true,
          division: true,
          district: true,
          isActive: true,
          verificationStatus: true,
          createdAt: true,
        },
      }),
    ]);

    const combined = this.composeActivityItems(
      {
        actions,
        reports,
        branches,
      },
      skip + safeLimit + 1,
    );

    return {
      data: combined.slice(skip, skip + safeLimit),
      meta: {
        page: safePage,
        limit: safeLimit,
        returned: Math.max(0, combined.slice(skip, skip + safeLimit).length),
        hasMore: combined.length > skip + safeLimit,
      },
    };
  }

  async getSettings() {
    const [
      adminUsers,
      totalBranches,
      activeBranches,
      pendingBranchApprovals,
      openModerationFlags,
    ] =
      await Promise.all([
        this.prisma.user.count({
          where: {
            role: {
              in: [UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF],
            },
          },
        }),
        this.prisma.branch.count(),
        this.prisma.branch.count({
          where: {
            isActive: true,
            verificationStatus: BranchVerificationStatus.APPROVED,
          },
        }),
        this.prisma.branch.count({
          where: {
            verificationStatus: BranchVerificationStatus.PENDING,
          },
        }),
        this.prisma.moderationFlag.count({
          where: {
            status: ModerationFlagStatus.OPEN,
          },
        }),
      ]);

    const redisUrl = this.configService.get<string>('REDIS_URL');
    const forceSync = this.configService.get<string>('JOBS_FORCE_SYNC') === 'true';
    const runtimeSettings = await this.runtimeSettingsService.getSettings();
    const envBaseUrl =
      this.configService.get<string>('APP_BASE_URL') ?? 'https://bloodflow.com.bd';
    const effectiveBaseUrl = runtimeSettings.appBaseUrlOverride ?? envBaseUrl;

    return {
      generatedAt: new Date().toISOString(),
      platform: {
        environment: process.env.NODE_ENV ?? 'development',
        appBaseUrl: effectiveBaseUrl,
        appBaseUrlSource: runtimeSettings.appBaseUrlOverride
          ? 'runtime_override'
          : 'env_default',
      },
      auth: {
        accessTokenTtl: this.configService.get<string>('JWT_ACCESS_EXPIRES', '15m'),
        refreshTokenTtl: this.configService.get<string>(
          'JWT_REFRESH_EXPIRES',
          '7d',
        ),
        bootstrapAdminConfigured: Boolean(
          this.configService.get<string>('BOOTSTRAP_ADMIN_SECRET'),
        ),
      },
      jobs: {
        redisConfigured: Boolean(redisUrl),
        forceSync,
        mode: forceSync
          ? 'inline'
          : redisUrl
            ? 'queued_or_inline_fallback'
            : 'inline',
      },
      governance: {
        adminUsers,
        totalBranches,
        activeBranches,
        pendingBranchApprovals,
        openModerationFlags,
      },
      runtime: runtimeSettings,
    };
  }

  async updateSettings(dto: UpdateAdminSettingsDto) {
    const appBaseUrlOverride = dto.clearAppBaseUrlOverride
      ? null
      : dto.appBaseUrlOverride;

    await this.runtimeSettingsService.updateSettings({
      appBaseUrlOverride,
    });

    return this.getSettings();
  }

  private toActionTone(actionType: string): 'success' | 'warning' | 'danger' | 'info' {
    if (actionType.includes('BAN') || actionType.includes('HIDE')) {
      return 'danger';
    }

    if (
      actionType.includes('WARN') ||
      actionType.includes('LOCK') ||
      actionType.includes('DEACTIVATE')
    ) {
      return 'warning';
    }

    if (
      actionType.includes('RESTORE') ||
      actionType.includes('ACTIVATE') ||
      actionType.includes('UNBAN')
    ) {
      return 'success';
    }

    return 'info';
  }

  private toActionLabel(actionType: string): string {
    if (actionType.includes('BAN')) {
      return 'BAN';
    }
    if (actionType.includes('WARN')) {
      return 'WARN';
    }
    if (actionType.includes('HIDE')) {
      return 'HIDE';
    }
    if (actionType.includes('RESTORE')) {
      return 'RESTORE';
    }
    if (actionType.includes('LOCK')) {
      return 'LOCK';
    }
    return 'MOD';
  }

  private composeActivityItems(
    sources: ActivitySourceRows,
    take: number,
  ): OverviewActivity[] {
    const actionItems: OverviewActivity[] = sources.actions.map((action) => {
      const actionType = action.actionType;
      const actionText = actionType.toLowerCase().replaceAll('_', ' ');
      const targetText = action.targetType.toLowerCase();
      const actor =
        action.performedBy.profile?.name?.trim() || `@${action.performedBy.slug}`;

      return {
        id: `mod:${action.id}`,
        at: action.createdAt.toISOString(),
        label: this.toActionLabel(actionType),
        tone: this.toActionTone(actionType),
        source: 'moderation_action',
        message: `${actor} ${actionText} on ${targetText} (${action.targetId.slice(0, 8)}...)`,
      };
    });

    const reportItems: OverviewActivity[] = sources.reports.map((report) => {
      const reporter =
        report.reporter.profile?.name?.trim() || `@${report.reporter.slug}`;
      const targetText = report.targetType.toLowerCase();
      const isOpen = report.status === ReportStatus.OPEN;
      const reportAction = isOpen ? 'opened report for' : `updated report (${report.status.toLowerCase()}) for`;

      return {
        id: `report:${report.id}`,
        at: report.createdAt.toISOString(),
        label: isOpen ? 'REPORT' : 'REVIEW',
        tone: isOpen ? 'warning' : 'info',
        source: 'report',
        message: `${reporter} ${reportAction} ${targetText} (${report.targetId.slice(0, 8)}...)`,
      };
    });

    const branchItems: OverviewActivity[] = sources.branches.map((branch) => ({
      id: `branch:${branch.id}`,
      at: branch.createdAt.toISOString(),
      label:
        branch.verificationStatus === BranchVerificationStatus.PENDING
          ? 'VERIFY'
          : branch.verificationStatus === BranchVerificationStatus.REJECTED
            ? 'REJECT'
            : 'BRANCH',
      tone:
        branch.verificationStatus === BranchVerificationStatus.PENDING
          ? 'warning'
          : branch.verificationStatus === BranchVerificationStatus.REJECTED
            ? 'danger'
            : 'success',
      source: 'branch',
      message: `Branch registered: ${branch.name} (${branch.division}, ${branch.district})`,
    }));

    return [...actionItems, ...reportItems, ...branchItems]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, Math.max(1, take));
  }
}
