import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ModerationFlagSource,
  ModerationFlagStatus,
  Prisma,
  ReportStatus,
  ReviewDecision,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateReviewDto } from './dto/create-review.dto';

type ListReviewsOptions = {
  reportId?: string;
  reviewerId?: string;
  decision?: ReviewDecision;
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

const reviewInclude = {
  reviewer: {
    select: userPreviewSelect,
  },
  report: {
    select: {
      id: true,
      targetType: true,
      targetId: true,
      reason: true,
      details: true,
      status: true,
      linkedFlagId: true,
      reviewedById: true,
      createdAt: true,
      updatedAt: true,
      reporter: {
        select: userPreviewSelect,
      },
      reviewedBy: {
        select: userPreviewSelect,
      },
      linkedFlag: {
        select: {
          id: true,
          status: true,
          source: true,
          targetType: true,
          targetId: true,
          createdAt: true,
        },
      },
    },
  },
} satisfies Prisma.ReviewInclude;

@Injectable()
export class ReviewService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actor: AuthUser, dto: CreateReviewDto) {
    const report = await this.prisma.report.findUnique({
      where: { id: dto.reportId },
      select: {
        id: true,
        targetType: true,
        targetId: true,
        reason: true,
        details: true,
        status: true,
        linkedFlagId: true,
      },
    });

    if (!report) {
      throw new NotFoundException('Report not found.');
    }

    if (
      report.status === ReportStatus.RESOLVED ||
      report.status === ReportStatus.REJECTED
    ) {
      throw new BadRequestException('This report is already closed.');
    }

    const note = dto.note?.trim();

    const result = await this.prisma.$transaction(async (tx) => {
      const review = await tx.review.create({
        data: {
          reportId: report.id,
          reviewerId: actor.sub,
          decision: dto.decision,
          note,
        },
        include: reviewInclude,
      });

      if (dto.decision === ReviewDecision.REJECT) {
        const updatedReport = await tx.report.update({
          where: { id: report.id },
          data: {
            status: ReportStatus.REJECTED,
            reviewedById: actor.sub,
            closedAt: new Date(),
          },
          select: {
            id: true,
            status: true,
            reviewedById: true,
            closedAt: true,
            linkedFlagId: true,
          },
        });

        return {
          review,
          report: updatedReport,
          flag: null,
        };
      }

      if (dto.decision === ReviewDecision.ESCALATE) {
        const updatedReport = await tx.report.update({
          where: { id: report.id },
          data: {
            status: ReportStatus.UNDER_REVIEW,
            reviewedById: actor.sub,
            closedAt: null,
          },
          select: {
            id: true,
            status: true,
            reviewedById: true,
            closedAt: true,
            linkedFlagId: true,
          },
        });

        return {
          review,
          report: updatedReport,
          flag: null,
        };
      }

      const existingFlag = await tx.moderationFlag.findFirst({
        where: {
          targetType: report.targetType,
          targetId: report.targetId,
          source: ModerationFlagSource.USER_REPORT,
          status: {
            in: [ModerationFlagStatus.OPEN, ModerationFlagStatus.IN_REVIEW],
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        select: {
          id: true,
        },
      });

      const mergedReason = [report.reason, report.details, note]
        .filter((value) => Boolean(value && value.trim().length > 0))
        .join(' | ');

      const flag = existingFlag
        ? await tx.moderationFlag.update({
            where: { id: existingFlag.id },
            data: {
              status: ModerationFlagStatus.OPEN,
              reason: mergedReason,
              source: ModerationFlagSource.USER_REPORT,
              reportedById: review.report.reporter.id,
              resolvedAt: null,
            },
            select: {
              id: true,
              status: true,
              source: true,
              createdAt: true,
            },
          })
        : await tx.moderationFlag.create({
            data: {
              targetType: report.targetType,
              targetId: report.targetId,
              source: ModerationFlagSource.USER_REPORT,
              reason: mergedReason,
              status: ModerationFlagStatus.OPEN,
              reportedById: review.report.reporter.id,
            },
            select: {
              id: true,
              status: true,
              source: true,
              createdAt: true,
            },
          });

      const updatedReport = await tx.report.update({
        where: { id: report.id },
        data: {
          status: ReportStatus.RESOLVED,
          reviewedById: actor.sub,
          linkedFlagId: flag.id,
          closedAt: new Date(),
        },
        select: {
          id: true,
          status: true,
          reviewedById: true,
          closedAt: true,
          linkedFlagId: true,
        },
      });

      return {
        review,
        report: updatedReport,
        flag,
      };
    });

    return result;
  }

  async list(options: ListReviewsOptions) {
    const skip = (options.page - 1) * options.limit;
    const where: Prisma.ReviewWhereInput = {
      reportId: options.reportId,
      reviewerId: options.reviewerId,
      decision: options.decision,
    };

    const [data, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'desc' }],
        include: reviewInclude,
      }),
      this.prisma.review.count({ where }),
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

  async getById(id: string) {
    const review = await this.prisma.review.findUnique({
      where: { id },
      include: reviewInclude,
    });

    if (!review) {
      throw new NotFoundException('Review not found.');
    }

    return review;
  }
}
