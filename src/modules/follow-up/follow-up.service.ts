import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BadgeLevel,
  FollowUpStatus,
  PointAction,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateFollowUpDto } from './dto/create-follow-up.dto';
import { RespondFollowUpDto } from './dto/respond-follow-up.dto';

type ListFollowUpsOptions = {
  mine: boolean;
  status?: FollowUpStatus;
  requestId?: string;
  page: number;
  limit: number;
};

const FOLLOW_UP_RESPONSE_POINTS = 10;

const userPreviewSelect = {
  id: true,
  slug: true,
  role: true,
  blood: true,
  profile: {
    select: {
      name: true,
      profileImage: true,
      division: true,
      district: true,
    },
  },
} satisfies Prisma.UserSelect;

const followUpInclude = {
  user: {
    select: userPreviewSelect,
  },
  request: {
    select: {
      id: true,
      slug: true,
      title: true,
      blood: true,
      hospitalName: true,
      status: true,
      creatorId: true,
    },
  },
} satisfies Prisma.DonationFollowUpInclude;

function badgeLevelForPoints(points: number): BadgeLevel {
  if (points >= 5000) return BadgeLevel.LEGEND;
  if (points >= 2000) return BadgeLevel.HERO;
  if (points >= 500) return BadgeLevel.LIFE_SAVER;
  return BadgeLevel.NONE;
}

@Injectable()
export class FollowUpService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actor: AuthUser, dto: CreateFollowUpDto) {
    if (!this.isAdminOrStaff(actor.role)) {
      throw new ForbiddenException(
        'Only platform admin or branch staff can schedule follow-up.',
      );
    }

    const userId = dto.userId.trim();
    const requestId = dto.requestId?.trim();
    const sentAt = dto.sentAt ? new Date(dto.sentAt) : this.defaultSentAt();

    if (userId.length === 0) {
      throw new BadRequestException('userId is required.');
    }

    if (Number.isNaN(sentAt.getTime())) {
      throw new BadRequestException('Invalid sentAt value.');
    }

    await this.assertUserExists(userId);

    if (requestId) {
      await this.assertRequestExists(requestId);

      const existing = await this.prisma.donationFollowUp.findFirst({
        where: {
          userId,
          requestId,
          status: {
            in: [FollowUpStatus.PENDING, FollowUpStatus.RESPONDED],
          },
        },
        select: {
          id: true,
          status: true,
        },
      });

      if (existing) {
        throw new ConflictException(
          `Follow-up already exists for this user/request (status: ${existing.status}).`,
        );
      }
    }

    try {
      return await this.prisma.donationFollowUp.create({
        data: {
          userId,
          requestId,
          sentAt,
          status: FollowUpStatus.PENDING,
        },
        include: followUpInclude,
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(actor: AuthUser, options: ListFollowUpsOptions) {
    const skip = (options.page - 1) * options.limit;

    const where: Prisma.DonationFollowUpWhereInput = {
      requestId: options.requestId,
      status: options.status,
    };

    if (!this.isAdmin(actor.role) || options.mine) {
      where.userId = actor.sub;
    }

    const [data, total] = await Promise.all([
      this.prisma.donationFollowUp.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'desc' }],
        include: followUpInclude,
      }),
      this.prisma.donationFollowUp.count({ where }),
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
    if (this.isAdmin(actor.role)) {
      const followUp = await this.prisma.donationFollowUp.findUnique({
        where: { id },
        include: followUpInclude,
      });

      if (!followUp) {
        throw new NotFoundException('Follow-up not found.');
      }

      return followUp;
    }

    const followUp = await this.prisma.donationFollowUp.findFirst({
      where: {
        id,
        userId: actor.sub,
      },
      include: followUpInclude,
    });

    if (followUp) {
      return followUp;
    }

    const exists = await this.prisma.donationFollowUp.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!exists) {
      throw new NotFoundException('Follow-up not found.');
    }

    throw new ForbiddenException('You do not have access to this follow-up.');
  }

  async respond(id: string, actor: AuthUser, dto: RespondFollowUpDto) {
    const existing = await this.prisma.donationFollowUp.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        status: true,
        sentAt: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Follow-up not found.');
    }

    if (!this.isAdmin(actor.role) && existing.userId !== actor.sub) {
      throw new ForbiddenException('You can respond only to your own follow-up.');
    }

    if (existing.status === FollowUpStatus.RESPONDED) {
      throw new BadRequestException('Follow-up has already been responded.');
    }

    if (existing.status === FollowUpStatus.MISSED) {
      throw new BadRequestException('Missed follow-up cannot be responded now.');
    }

    if (existing.sentAt > new Date() && existing.userId === actor.sub) {
      throw new BadRequestException(
        'This follow-up is scheduled for later and cannot be responded yet.',
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.donationFollowUp.update({
          where: { id },
          data: {
            status: FollowUpStatus.RESPONDED,
            responseAt: new Date(),
            answer: dto.answer as Prisma.InputJsonValue,
          },
          include: followUpInclude,
        });

        await this.awardResponsePoints(tx, updated.userId, updated.id);
        return updated;
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async markMissed(id: string, actor: AuthUser) {
    if (!this.isAdminOrStaff(actor.role)) {
      throw new ForbiddenException(
        'Only platform admin or branch staff can mark follow-up as missed.',
      );
    }

    const existing = await this.prisma.donationFollowUp.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Follow-up not found.');
    }

    if (existing.status === FollowUpStatus.RESPONDED) {
      throw new BadRequestException('Responded follow-up cannot be marked missed.');
    }

    if (existing.status === FollowUpStatus.MISSED) {
      return this.getById(id, actor);
    }

    return this.prisma.donationFollowUp.update({
      where: { id },
      data: {
        status: FollowUpStatus.MISSED,
      },
      include: followUpInclude,
    });
  }

  private async awardResponsePoints(
    tx: Prisma.TransactionClient,
    userId: string,
    followUpId: string,
  ) {
    const rewardAccount = await tx.rewardAccount.findUnique({
      where: { userId },
      select: {
        id: true,
        totalPoints: true,
      },
    });

    if (!rewardAccount) {
      return;
    }

    const existingPointTx = await tx.pointTransaction.findFirst({
      where: {
        rewardAccountId: rewardAccount.id,
        action: PointAction.FOLLOW_UP_RESPONSE,
        referenceId: followUpId,
      },
      select: {
        id: true,
      },
    });

    if (existingPointTx) {
      return;
    }

    const newTotal = rewardAccount.totalPoints + FOLLOW_UP_RESPONSE_POINTS;

    await tx.rewardAccount.update({
      where: {
        id: rewardAccount.id,
      },
      data: {
        totalPoints: newTotal,
        badgeLevel: badgeLevelForPoints(newTotal),
      },
    });

    await tx.pointTransaction.create({
      data: {
        rewardAccountId: rewardAccount.id,
        userId,
        action: PointAction.FOLLOW_UP_RESPONSE,
        points: FOLLOW_UP_RESPONSE_POINTS,
        referenceId: followUpId,
        notes: 'Post-donation follow-up response completed.',
      },
    });
  }

  private defaultSentAt(): Date {
    const now = new Date();
    return new Date(now.getTime() + 24 * 60 * 60 * 1000);
  }

  private async assertUserExists(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }
  }

  private async assertRequestExists(requestId: string): Promise<void> {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: { id: true },
    });

    if (!request) {
      throw new NotFoundException('Blood request not found.');
    }
  }

  private isAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    );
  }

  private isAdminOrStaff(role: UserRole): boolean {
    return (
      this.isAdmin(role) ||
      role === UserRole.BRANCH_MANAGER ||
      role === UserRole.BRANCH_STAFF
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

      if (error.code === 'P2025') {
        throw new NotFoundException('Requested record was not found.');
      }
    }

    throw error;
  }
}
