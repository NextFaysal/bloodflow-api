import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ModerationTargetType,
  Prisma,
  ReportStatus,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateReportDto } from './dto/create-report.dto';

type ListReportsOptions = {
  status?: ReportStatus;
  targetType?: ModerationTargetType;
  mine: boolean;
  page: number;
  limit: number;
};

const userPreviewSelect = {
  id: true,
  slug: true,
  role: true,
  profile: {
    select: {
      name: true,
      profileImage: true,
      division: true,
      district: true,
    },
  },
} satisfies Prisma.UserSelect;

const reportInclude = {
  reporter: {
    select: userPreviewSelect,
  },
  reviewedBy: {
    select: userPreviewSelect,
  },
  linkedFlag: {
    select: {
      id: true,
      targetType: true,
      targetId: true,
      source: true,
      status: true,
      createdAt: true,
      resolvedAt: true,
    },
  },
  _count: {
    select: {
      reviews: true,
    },
  },
} satisfies Prisma.ReportInclude;

@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actor: AuthUser, dto: CreateReportDto) {
    await this.assertTargetExists(dto.targetType, dto.targetId);

    const existing = await this.prisma.report.findFirst({
      where: {
        reporterId: actor.sub,
        targetType: dto.targetType,
        targetId: dto.targetId,
        status: {
          in: [ReportStatus.OPEN, ReportStatus.UNDER_REVIEW],
        },
      },
      select: {
        id: true,
      },
    });

    if (existing) {
      throw new ConflictException(
        'You already have an active report for this target.',
      );
    }

    try {
      return this.prisma.report.create({
        data: {
          reporterId: actor.sub,
          targetType: dto.targetType,
          targetId: dto.targetId,
          reason: dto.reason.trim(),
          details: dto.details?.trim(),
          status: ReportStatus.OPEN,
        },
        include: reportInclude,
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(actor: AuthUser, options: ListReportsOptions) {
    const skip = (options.page - 1) * options.limit;
    const where: Prisma.ReportWhereInput = {
      status: options.status,
      targetType: options.targetType,
    };

    const moderator = this.isModeratorRole(actor.role);
    if (!moderator || options.mine) {
      where.reporterId = actor.sub;
    }

    const [data, total] = await Promise.all([
      this.prisma.report.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'desc' }],
        include: reportInclude,
      }),
      this.prisma.report.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page: options.page,
        limit: options.limit,
        totalPages: Math.ceil(total / options.limit),
      },
    };
  }

  async getById(id: string, actor: AuthUser) {
    if (this.isModeratorRole(actor.role)) {
      const report = await this.prisma.report.findUnique({
        where: { id },
        include: {
          ...reportInclude,
          reviews: {
            orderBy: [{ createdAt: 'desc' }],
            include: {
              reviewer: {
                select: userPreviewSelect,
              },
            },
          },
        },
      });

      if (!report) {
        throw new NotFoundException('Report not found.');
      }

      return report;
    }

    const report = await this.prisma.report.findFirst({
      where: {
        id,
        reporterId: actor.sub,
      },
      include: {
        ...reportInclude,
        reviews: {
          orderBy: [{ createdAt: 'desc' }],
          include: {
            reviewer: {
              select: userPreviewSelect,
            },
          },
        },
      },
    });

    if (report) {
      return report;
    }

    const exists = await this.prisma.report.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!exists) {
      throw new NotFoundException('Report not found.');
    }

    throw new ForbiddenException('You do not have access to this report.');
  }

  async updateStatus(id: string, actor: AuthUser, status: ReportStatus) {
    if (!this.isModeratorRole(actor.role)) {
      throw new ForbiddenException('Only moderators can change report status.');
    }

    const report = await this.prisma.report.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
      },
    });

    if (!report) {
      throw new NotFoundException('Report not found.');
    }

    const closedAt =
      status === ReportStatus.RESOLVED || status === ReportStatus.REJECTED
        ? new Date()
        : null;

    return this.prisma.report.update({
      where: { id },
      data: {
        status,
        reviewedById:
          status === ReportStatus.OPEN ? null : actor.sub,
        closedAt,
      },
      include: reportInclude,
    });
  }

  private async assertTargetExists(targetType: ModerationTargetType, targetId: string) {
    let exists = false;

    if (targetType === ModerationTargetType.POST) {
      const post = await this.prisma.post.findUnique({
        where: { id: targetId },
        select: { id: true, isArchived: true },
      });
      exists = Boolean(post && !post.isArchived);
    } else if (targetType === ModerationTargetType.COMMENT) {
      const comment = await this.prisma.comment.findUnique({
        where: { id: targetId },
        select: { id: true, isDeleted: true },
      });
      exists = Boolean(comment && !comment.isDeleted);
    } else if (targetType === ModerationTargetType.GROUP) {
      const group = await this.prisma.communityGroup.findUnique({
        where: { id: targetId },
        select: { id: true, isActive: true },
      });
      exists = Boolean(group && group.isActive);
    } else if (targetType === ModerationTargetType.USER) {
      const user = await this.prisma.user.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      exists = Boolean(user);
    } else if (targetType === ModerationTargetType.MESSAGE) {
      const message = await this.prisma.message.findUnique({
        where: { id: targetId },
        select: { id: true, deletedAt: true },
      });
      exists = Boolean(message && !message.deletedAt);
    }

    if (!exists) {
      throw new NotFoundException(`Target not found for type '${targetType}'.`);
    }
  }

  private isModeratorRole(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF ||
      role === UserRole.VOLUNTEER_MOD
    );
  }

  private rethrowKnownErrors(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException('A unique field already exists.');
      }

      if (error.code === 'P2003') {
        throw new BadRequestException('Invalid relation reference in request payload.');
      }
    }

    throw error;
  }
}
