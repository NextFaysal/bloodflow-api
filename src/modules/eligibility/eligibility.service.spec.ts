import { BadgeLevel, EligibilityResult, PointAction } from '@prisma/client';
import { EligibilityService } from './eligibility.service';

type MockPrisma = {
  eligibilityCheck: {
    create: jest.Mock;
    findMany: jest.Mock;
    findFirst: jest.Mock;
  };
  rewardAccount: {
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  pointTransaction: {
    create: jest.Mock;
  };
};

function createPrisma(): MockPrisma {
  return {
    eligibilityCheck: {
      create: jest.fn(async ({ data }) => ({ id: 'check-1', ...data })),
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    rewardAccount: {
      findUnique: jest.fn(async () => ({ id: 'reward-1', totalPoints: 495 })),
      update: jest.fn(),
    },
    pointTransaction: {
      create: jest.fn(),
    },
  };
}

describe('EligibilityService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-04-28T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('marks healthy donors as eligible and awards check points', async () => {
    const prisma = createPrisma();
    const service = new EligibilityService(prisma as never);

    const result = await service.checkEligibility('user-1', {
      weight: 64,
      recentIllness: false,
      onMedication: false,
      recentSurgery: false,
    });

    expect(result.result).toBe(EligibilityResult.ELIGIBLE);
    expect(result.reason).toContain('eligible');
    expect(prisma.rewardAccount.update).toHaveBeenCalledWith({
      where: { id: 'reward-1' },
      data: {
        totalPoints: 500,
        badgeLevel: BadgeLevel.LIFE_SAVER,
      },
    });
    expect(prisma.pointTransaction.create).toHaveBeenCalledWith({
      data: {
        rewardAccountId: 'reward-1',
        userId: 'user-1',
        action: PointAction.ELIGIBILITY_CHECK,
        points: 5,
        notes: 'Pre-screening eligibility check completed.',
      },
    });
  });

  it('blocks underweight donors without setting a retry date', async () => {
    const prisma = createPrisma();
    const service = new EligibilityService(prisma as never);

    const result = await service.checkEligibility('user-1', {
      weight: 49,
      recentIllness: false,
      onMedication: false,
      recentSurgery: false,
    });

    expect(result.result).toBe(EligibilityResult.INELIGIBLE_PERMANENT);
    expect(result.reason).toContain('Minimum weight');
    expect(result.canDonateAt).toBeNull();
  });

  it('sets a temporary retry date for recent illness', async () => {
    const prisma = createPrisma();
    const service = new EligibilityService(prisma as never);

    const result = await service.checkEligibility('user-1', {
      weight: 64,
      recentIllness: true,
      onMedication: false,
      recentSurgery: false,
    });

    expect(result.result).toBe(EligibilityResult.INELIGIBLE_TEMPORARY);
    expect(result.canDonateAt?.toISOString()).toBe('2026-05-12T00:00:00.000Z');
  });

  it('enforces the 90-day donation interval', async () => {
    const prisma = createPrisma();
    const service = new EligibilityService(prisma as never);

    const result = await service.checkEligibility('user-1', {
      lastDonation: '2026-03-29T00:00:00.000Z',
      weight: 64,
      recentIllness: false,
      onMedication: false,
      recentSurgery: false,
    });

    expect(result.result).toBe(EligibilityResult.INELIGIBLE_TEMPORARY);
    expect(result.reason).toContain('30 days ago');
    expect(result.canDonateAt?.toISOString()).toBe('2026-06-27T00:00:00.000Z');
  });
});
