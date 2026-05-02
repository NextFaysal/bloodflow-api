import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class ReferralService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyReferrals(userId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { referralCode: true },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    const [referrals, total] = await Promise.all([
      this.prisma.referral.findMany({
        where: { referrerId: userId },
        skip,
        take: limit,
        orderBy: { referredAt: 'desc' },
        include: {
          referee: {
            select: {
              id: true,
              slug: true,
              createdAt: true,
              profile: {
                select: {
                  name: true,
                  profileImage: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.referral.count({ where: { referrerId: userId } }),
    ]);

    return {
      referralCode: user.referralCode,
      data: referrals,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getReferralStats(userId: string) {
    const [totalReferred, totalDonated] = await Promise.all([
      this.prisma.referral.count({ where: { referrerId: userId } }),
      this.prisma.referral.count({
        where: { referrerId: userId, status: 'DONATED' },
      }),
    ]);

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { referralCode: true },
    });

    return {
      referralCode: user?.referralCode ?? null,
      totalReferred,
      totalDonated,
      conversionRate:
        totalReferred > 0
          ? Math.round((totalDonated / totalReferred) * 100)
          : 0,
    };
  }
}
