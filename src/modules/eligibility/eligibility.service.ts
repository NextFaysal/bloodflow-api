import { Injectable } from '@nestjs/common';
import {
  BadgeLevel,
  EligibilityResult,
  PointAction,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateEligibilityCheckDto } from './dto/create-eligibility-check.dto';

const MIN_DONATION_INTERVAL_DAYS = 90; // 3 months
const MIN_WEIGHT_KG = 50;
const ELIGIBILITY_CHECK_POINTS = 5;

function badgeLevelForPoints(points: number): BadgeLevel {
  if (points >= 5000) return BadgeLevel.LEGEND;
  if (points >= 2000) return BadgeLevel.HERO;
  if (points >= 500) return BadgeLevel.LIFE_SAVER;
  return BadgeLevel.NONE;
}

@Injectable()
export class EligibilityService {
  constructor(private readonly prisma: PrismaService) {}

  async checkEligibility(userId: string, dto: CreateEligibilityCheckDto) {
    let result: EligibilityResult = EligibilityResult.ELIGIBLE;
    let reason: string | null = null;
    let canDonateAt: Date | null = null;

    // Check weight
    if (dto.weight < MIN_WEIGHT_KG) {
      result = EligibilityResult.INELIGIBLE_PERMANENT;
      reason = `Minimum weight is ${MIN_WEIGHT_KG} kg. Your weight (${dto.weight} kg) does not meet the requirement.`;
    }

    // Check recent surgery
    if (result === EligibilityResult.ELIGIBLE && dto.recentSurgery) {
      result = EligibilityResult.INELIGIBLE_PERMANENT;
      reason = 'You had recent surgery. Please consult a doctor before donating.';
    }

    // Check medication
    if (result === EligibilityResult.ELIGIBLE && dto.onMedication) {
      result = EligibilityResult.INELIGIBLE_TEMPORARY;
      reason = 'You are currently on medication. Please wait until your treatment is complete.';
    }

    // Check recent illness
    if (result === EligibilityResult.ELIGIBLE && dto.recentIllness) {
      result = EligibilityResult.INELIGIBLE_TEMPORARY;
      reason = 'You had a recent illness. Please wait at least 14 days after full recovery.';
      canDonateAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    }

    // Check last donation date
    if (result === EligibilityResult.ELIGIBLE && dto.lastDonation) {
      const lastDate = new Date(dto.lastDonation);
      const daysSinceLastDonation = Math.floor(
        (Date.now() - lastDate.getTime()) / (1000 * 60 * 60 * 24),
      );

      if (daysSinceLastDonation < MIN_DONATION_INTERVAL_DAYS) {
        result = EligibilityResult.INELIGIBLE_TEMPORARY;
        const remainingDays = MIN_DONATION_INTERVAL_DAYS - daysSinceLastDonation;
        reason = `You donated ${daysSinceLastDonation} days ago. Please wait ${remainingDays} more days.`;
        canDonateAt = new Date(
          lastDate.getTime() + MIN_DONATION_INTERVAL_DAYS * 24 * 60 * 60 * 1000,
        );
      }
    }

    if (result === EligibilityResult.ELIGIBLE) {
      reason = 'You are eligible to donate blood! Find a nearby request or blood bank.';
    }

    // Save the check
    const check = await this.prisma.eligibilityCheck.create({
      data: {
        userId,
        answers: {
          lastDonation: dto.lastDonation,
          weight: dto.weight,
          recentIllness: dto.recentIllness,
          onMedication: dto.onMedication,
          recentSurgery: dto.recentSurgery,
          recentTravel: dto.recentTravel,
        },
        result,
        reason,
        canDonateAt,
      },
    });

    // Award points for doing the check
    await this.awardPoints(userId);

    return check;
  }

  async getHistory(userId: string) {
    return this.prisma.eligibilityCheck.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
  }

  async getLatest(userId: string) {
    return this.prisma.eligibilityCheck.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async awardPoints(userId: string) {
    const rewardAccount = await this.prisma.rewardAccount.findUnique({
      where: { userId },
      select: { id: true, totalPoints: true },
    });

    if (!rewardAccount) return;

    const newTotal = rewardAccount.totalPoints + ELIGIBILITY_CHECK_POINTS;

    await this.prisma.rewardAccount.update({
      where: { id: rewardAccount.id },
      data: {
        totalPoints: newTotal,
        badgeLevel: badgeLevelForPoints(newTotal),
      },
    });

    await this.prisma.pointTransaction.create({
      data: {
        rewardAccountId: rewardAccount.id,
        userId,
        action: PointAction.ELIGIBILITY_CHECK,
        points: ELIGIBILITY_CHECK_POINTS,
        notes: 'Pre-screening eligibility check completed.',
      },
    });
  }
}
