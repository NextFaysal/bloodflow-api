import { Injectable, NotFoundException } from '@nestjs/common';
import {
  BadgeLevel,
  NotificationType,
  PointAction,
  Prisma,
  ShareContentType,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { badgeLevelForPoints } from '../auth/auth.utils';
import { NotificationService } from '../notification/notification.service';

const SHARE_DONATION_BONUS_POINTS = 100;

@Injectable()
export class ShareAttributionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
  ) {}

  async attributeDonation(
    requestId: string,
    donorId: string,
    sharerId?: string,
  ) {
    const [request, donor] = await Promise.all([
      this.prisma.bloodRequest.findUnique({
        where: { id: requestId },
        select: { id: true },
      }),
      this.prisma.user.findUnique({
        where: { id: donorId },
        select: { id: true },
      }),
    ]);

    if (!request) {
      throw new NotFoundException('Blood request not found.');
    }

    if (!donor) {
      throw new NotFoundException('Donor not found.');
    }

    const candidateShare = await this.findCandidateShare(requestId, donorId, sharerId);
    if (!candidateShare) {
      return {
        attributed: false,
        reason: 'No eligible share log found for attribution.',
      };
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const alreadyAttributed = await tx.shareLog.findFirst({
        where: {
          contentType: ShareContentType.BLOOD_REQUEST,
          contentId: requestId,
          donationAttributed: true,
          attributedDonorId: donorId,
        },
        select: { id: true },
      });

      if (alreadyAttributed) {
        return {
          attributed: false as const,
          reason: 'Donation already attributed for this donor/request.',
        };
      }

      const updatedShare = await tx.shareLog.update({
        where: { id: candidateShare.id },
        data: {
          donationAttributed: true,
          attributedDonorId: donorId,
          attributedAt: new Date(),
        },
      });

      const rewardAccount = await this.ensureRewardAccount(tx, updatedShare.sharerId);
      const nextTotal = rewardAccount.totalPoints + SHARE_DONATION_BONUS_POINTS;

      await tx.rewardAccount.update({
        where: { id: rewardAccount.id },
        data: {
          totalPoints: nextTotal,
          badgeLevel: badgeLevelForPoints(nextTotal),
        },
      });

      await tx.pointTransaction.create({
        data: {
          rewardAccountId: rewardAccount.id,
          userId: updatedShare.sharerId,
          action: PointAction.REFERRAL_DONATION,
          points: SHARE_DONATION_BONUS_POINTS,
          referenceId: `share:${updatedShare.id}:donor:${donorId}`,
          notes: 'SHARE_ATTRIBUTION_DONATION',
        },
      });

      return {
        attributed: true as const,
        shareLog: updatedShare,
        sharerId: updatedShare.sharerId,
      };
    });

    if (!result.attributed) {
      return result;
    }

    await this.notificationService.create({
      userId: result.sharerId,
      title: 'Share bonus unlocked',
      body: 'Your shared post saved a life! +100 pts',
      type: NotificationType.REWARD,
      data: {
        requestId,
        donorId,
        shareId: result.shareLog.id,
        points: SHARE_DONATION_BONUS_POINTS,
      },
    });

    return {
      attributed: true,
      pointsAwarded: SHARE_DONATION_BONUS_POINTS,
      shareLog: result.shareLog,
    };
  }

  async tryAttributeDonation(
    requestId: string,
    donorId: string,
    sharerId?: string,
  ) {
    try {
      return await this.attributeDonation(requestId, donorId, sharerId);
    } catch {
      return {
        attributed: false,
      };
    }
  }

  private async findCandidateShare(
    requestId: string,
    donorId: string,
    sharerId?: string,
  ) {
    return this.prisma.shareLog.findFirst({
      where: {
        contentType: ShareContentType.BLOOD_REQUEST,
        contentId: requestId,
        donationAttributed: false,
        sharerId: sharerId ?? undefined,
        ...(sharerId
          ? {}
          : {
              NOT: {
                sharerId: donorId,
              },
            }),
      },
      orderBy: {
        createdAt: 'asc',
      },
    });
  }

  private async ensureRewardAccount(
    tx: Prisma.TransactionClient,
    userId: string,
  ) {
    const existing = await tx.rewardAccount.findUnique({
      where: { userId },
      select: {
        id: true,
        totalPoints: true,
      },
    });

    if (existing) {
      return existing;
    }

    return tx.rewardAccount.create({
      data: {
        userId,
        totalPoints: 0,
        badgeLevel: BadgeLevel.NONE,
      },
      select: {
        id: true,
        totalPoints: true,
      },
    });
  }
}
