import { Injectable, NotFoundException } from '@nestjs/common';
import { BadgeLevel, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class RewardService {
  constructor(private readonly prisma: PrismaService) {}

  async getAccount(userId: string) {
    const account = await this.prisma.rewardAccount.findUnique({
      where: { userId },
      include: {
        transactions: {
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });

    if (!account) {
      throw new NotFoundException('Reward account not found.');
    }

    return account;
  }

  async getTransactions(userId: string, page = 1, limit = 20) {
    const account = await this.prisma.rewardAccount.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!account) {
      throw new NotFoundException('Reward account not found.');
    }

    const skip = (page - 1) * limit;

    const [transactions, total] = await Promise.all([
      this.prisma.pointTransaction.findMany({
        where: { rewardAccountId: account.id },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.pointTransaction.count({
        where: { rewardAccountId: account.id },
      }),
    ]);

    return {
      data: transactions,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getLeaderboard(
    scope: 'national' | 'division' | 'district' = 'national',
    location?: string,
    page = 1,
    limit = 20,
  ) {
    const skip = (page - 1) * limit;

    const where: Prisma.RewardAccountWhereInput = {};

    if (scope === 'division' && location) {
      where.user = {
        profile: { division: location },
      };
    } else if (scope === 'district' && location) {
      where.user = {
        profile: { district: location },
      };
    }

    const [entries, total] = await Promise.all([
      this.prisma.rewardAccount.findMany({
        where,
        skip,
        take: limit,
        orderBy: { totalPoints: 'desc' },
        include: {
          user: {
            select: {
              id: true,
              slug: true,
              blood: true,
              profile: {
                select: {
                  name: true,
                  profileImage: true,
                  division: true,
                  district: true,
                  totalDonated: true,
                  badgeLevel: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.rewardAccount.count({ where }),
    ]);

    // Calculate rank
    const ranked = entries.map((entry, index) => ({
      ...entry,
      rank: skip + index + 1,
    }));

    return {
      data: ranked,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
