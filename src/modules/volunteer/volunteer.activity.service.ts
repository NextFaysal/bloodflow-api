import { Injectable, NotFoundException } from '@nestjs/common';
import { BadgeLevel, PointAction, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { badgeLevelForPoints } from '../auth/auth.utils';

const WEEKLY_SOCIAL_POINT_CAP = 100;
const DAILY_ACTIVITY_POINTS = 5;
const STREAK_7_BONUS_POINTS = 50;
const STREAK_30_BONUS_POINTS = 200;

type SocialActionInput = {
  userId: string;
  actionKey: string;
  requestedPoints: number;
  referenceId?: string;
  metadata?: Record<string, unknown>;
};

type SocialActionResult = {
  awardedSocialPoints: number;
  awardedDailyPoints: number;
  awardedStreakPoints: number;
  totalAwardedPoints: number;
  weeklyActionPoints: number;
  capReached: boolean;
  volunteerStreak: number;
  longestStreak: number;
  volunteerScore: number;
};

@Injectable()
export class VolunteerActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async registerSocialAction(input: SocialActionInput): Promise<SocialActionResult> {
    const sanitizedRequestedPoints = Math.max(0, Math.floor(input.requestedPoints));
    const today = this.startOfDayUtc(new Date());

    return this.prisma.$transaction(async (tx) => {
      const profile = await this.requireUserProfile(tx, input.userId);
      const rewardAccount = await this.ensureRewardAccount(tx, input.userId);

      const remaining = Math.max(0, WEEKLY_SOCIAL_POINT_CAP - profile.weeklyActionPoints);
      const awardedSocialPoints = Math.min(sanitizedRequestedPoints, remaining);
      const capReached =
        sanitizedRequestedPoints > 0 &&
        (awardedSocialPoints < sanitizedRequestedPoints || remaining <= 0);

      const existingDailyActivity = await tx.dailyActivityLog.findUnique({
        where: {
          userId_date: {
            userId: input.userId,
            date: today,
          },
        },
        select: { id: true },
      });

      let awardedDailyPoints = 0;
      let awardedStreakPoints = 0;
      let nextVolunteerStreak = profile.volunteerStreak;
      let nextLongestStreak = profile.longestStreak;

      if (!existingDailyActivity) {
        await tx.dailyActivityLog.create({
          data: {
            userId: input.userId,
            date: today,
          },
        });

        nextVolunteerStreak = this.computeNextStreak(profile.lastActiveDate, today, profile.volunteerStreak);
        nextLongestStreak = Math.max(profile.longestStreak, nextVolunteerStreak);

        awardedDailyPoints = DAILY_ACTIVITY_POINTS;
        if (nextVolunteerStreak === 30) {
          awardedStreakPoints = STREAK_30_BONUS_POINTS;
        } else if (nextVolunteerStreak === 7) {
          awardedStreakPoints = STREAK_7_BONUS_POINTS;
        }
      }

      const profilePatch: Prisma.UserProfileUpdateInput = {};
      if (awardedSocialPoints > 0) {
        profilePatch.weeklyActionPoints = {
          increment: awardedSocialPoints,
        };
      }

      if (!existingDailyActivity) {
        profilePatch.volunteerStreak = nextVolunteerStreak;
        profilePatch.longestStreak = nextLongestStreak;
        profilePatch.lastActiveDate = today;
      }

      if (Object.keys(profilePatch).length > 0) {
        await tx.userProfile.update({
          where: { userId: input.userId },
          data: profilePatch,
        });
      }

      const totalAwardedPoints = awardedSocialPoints + awardedDailyPoints + awardedStreakPoints;
      if (totalAwardedPoints > 0) {
        const nextTotalPoints = rewardAccount.totalPoints + totalAwardedPoints;

        await tx.rewardAccount.update({
          where: { id: rewardAccount.id },
          data: {
            totalPoints: nextTotalPoints,
            badgeLevel: badgeLevelForPoints(nextTotalPoints),
          },
        });

        const pointTransactions: Prisma.PointTransactionCreateManyInput[] = [];
        if (awardedSocialPoints > 0) {
          pointTransactions.push({
            rewardAccountId: rewardAccount.id,
            userId: input.userId,
            action: PointAction.VOLUNTEER_ACTION,
            points: awardedSocialPoints,
            referenceId: input.referenceId,
            notes: `SOCIAL_${input.actionKey.toUpperCase()}`,
          });
        }

        if (awardedDailyPoints > 0) {
          pointTransactions.push({
            rewardAccountId: rewardAccount.id,
            userId: input.userId,
            action: PointAction.VOLUNTEER_ACTION,
            points: awardedDailyPoints,
            referenceId: this.buildDateReferenceId(today),
            notes: 'DAILY_ACTIVITY',
          });
        }

        if (awardedStreakPoints > 0) {
          pointTransactions.push({
            rewardAccountId: rewardAccount.id,
            userId: input.userId,
            action: PointAction.VOLUNTEER_ACTION,
            points: awardedStreakPoints,
            referenceId: this.buildDateReferenceId(today),
            notes: `STREAK_${nextVolunteerStreak}`,
          });
        }

        await tx.pointTransaction.createMany({
          data: pointTransactions,
        });
      }

      const weeklyActionPoints = profile.weeklyActionPoints + awardedSocialPoints;
      const volunteerScore = await this.recalculateVolunteerScoreTx(
        tx,
        input.userId,
        nextVolunteerStreak,
      );

      return {
        awardedSocialPoints,
        awardedDailyPoints,
        awardedStreakPoints,
        totalAwardedPoints,
        weeklyActionPoints,
        capReached,
        volunteerStreak: nextVolunteerStreak,
        longestStreak: nextLongestStreak,
        volunteerScore,
      };
    });
  }

  async recalculateVolunteerScoreForUser(userId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const profile = await this.requireUserProfile(tx, userId);
      return this.recalculateVolunteerScoreTx(tx, userId, profile.volunteerStreak);
    });
  }

  async recalculateVolunteerScoresForAllUsers() {
    const profiles = await this.prisma.userProfile.findMany({
      select: { userId: true },
    });

    for (const profile of profiles) {
      await this.recalculateVolunteerScoreForUser(profile.userId);
    }

    return {
      processedUsers: profiles.length,
    };
  }

  async resetWeeklyActionPoints() {
    const result = await this.prisma.userProfile.updateMany({
      data: {
        weeklyActionPoints: 0,
      },
    });

    return {
      updatedUsers: result.count,
    };
  }

  async resetBrokenStreaks() {
    const today = this.startOfDayUtc(new Date());
    const yesterday = this.addDays(today, -1);

    const result = await this.prisma.userProfile.updateMany({
      where: {
        volunteerStreak: {
          gt: 0,
        },
        OR: [
          {
            lastActiveDate: null,
          },
          {
            lastActiveDate: {
              lt: yesterday,
            },
          },
        ],
      },
      data: {
        volunteerStreak: 0,
      },
    });

    return {
      resetUsers: result.count,
    };
  }

  async getVolunteerStats(userId: string) {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: {
        userId: true,
        volunteerStreak: true,
        longestStreak: true,
        lastActiveDate: true,
        volunteerScore: true,
        weeklyActionPoints: true,
        badgeLevel: true,
      },
    });

    if (!profile) {
      throw new NotFoundException('User profile not found.');
    }

    return profile;
  }

  private async recalculateVolunteerScoreTx(
    tx: Prisma.TransactionClient,
    userId: string,
    volunteerStreak: number,
  ): Promise<number> {
    const weekStart = this.startOfWeekUtc(new Date());

    const [weeklyActiveDays, profile] = await Promise.all([
      tx.dailyActivityLog.count({
        where: {
          userId,
          date: {
            gte: weekStart,
          },
        },
      }),
      tx.userProfile.findUnique({
        where: { userId },
        select: {
          totalDonated: true,
        },
      }),
    ]);

    if (!profile) {
      throw new NotFoundException('User profile not found.');
    }

    const streakComponent = Math.min(Math.max(volunteerStreak, 0) / 30, 1);
    const weeklyComponent = Math.min(weeklyActiveDays / 7, 1);
    const donationComponent = Math.min(profile.totalDonated / 10, 1);
    const rawScore = 0.4 * streakComponent + 0.4 * weeklyComponent + 0.2 * donationComponent;
    const volunteerScore = Number(rawScore.toFixed(4));

    await tx.userProfile.update({
      where: { userId },
      data: {
        volunteerScore,
      },
    });

    return volunteerScore;
  }

  private async requireUserProfile(tx: Prisma.TransactionClient, userId: string) {
    const profile = await tx.userProfile.findUnique({
      where: { userId },
      select: {
        userId: true,
        volunteerStreak: true,
        longestStreak: true,
        lastActiveDate: true,
        weeklyActionPoints: true,
      },
    });

    if (!profile) {
      throw new NotFoundException('User profile not found.');
    }

    return profile;
  }

  private async ensureRewardAccount(tx: Prisma.TransactionClient, userId: string) {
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

  private computeNextStreak(
    lastActiveDate: Date | null,
    today: Date,
    currentStreak: number,
  ): number {
    if (!lastActiveDate) {
      return 1;
    }

    const normalizedLastActive = this.startOfDayUtc(lastActiveDate);
    if (this.isSameDate(normalizedLastActive, today)) {
      return Math.max(currentStreak, 1);
    }

    const yesterday = this.addDays(today, -1);
    if (this.isSameDate(normalizedLastActive, yesterday)) {
      return currentStreak + 1;
    }

    return 1;
  }

  private buildDateReferenceId(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  private startOfWeekUtc(date: Date): Date {
    const base = this.startOfDayUtc(date);
    const day = base.getUTCDay();
    const diffToMonday = (day + 6) % 7;
    return this.addDays(base, -diffToMonday);
  }

  private startOfDayUtc(date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }

  private addDays(date: Date, days: number): Date {
    return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
  }

  private isSameDate(a: Date, b: Date): boolean {
    return (
      a.getUTCFullYear() === b.getUTCFullYear() &&
      a.getUTCMonth() === b.getUTCMonth() &&
      a.getUTCDate() === b.getUTCDate()
    );
  }
}
