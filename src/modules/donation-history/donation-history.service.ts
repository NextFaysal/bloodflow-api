import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class DonationHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyHistory(userId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;

    const [donations, total] = await Promise.all([
      this.prisma.donationHistory.findMany({
        where: { donorId: userId },
        skip,
        take: limit,
        orderBy: { donatedAt: 'desc' },
        include: {
          request: {
            select: {
              id: true,
              title: true,
              hospitalName: true,
              blood: true,
              status: true,
            },
          },
          confirmedBy: {
            select: {
              id: true,
              slug: true,
              profile: {
                select: { name: true },
              },
            },
          },
        },
      }),
      this.prisma.donationHistory.count({ where: { donorId: userId } }),
    ]);

    return {
      data: donations,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getDonationById(id: string, userId: string) {
    const donation = await this.prisma.donationHistory.findFirst({
      where: { id, donorId: userId },
      include: {
        request: {
          select: {
            id: true,
            title: true,
            hospitalName: true,
            blood: true,
            status: true,
            createdAt: true,
          },
        },
        confirmedBy: {
          select: {
            id: true,
            slug: true,
            profile: { select: { name: true } },
          },
        },
      },
    });

    if (!donation) {
      throw new NotFoundException('Donation record not found.');
    }

    return donation;
  }

  async getStats(userId: string) {
    const [totalDonations, totalUnits, lastDonation] = await Promise.all([
      this.prisma.donationHistory.count({ where: { donorId: userId } }),
      this.prisma.donationHistory.aggregate({
        where: { donorId: userId },
        _sum: { units: true },
      }),
      this.prisma.donationHistory.findFirst({
        where: { donorId: userId },
        orderBy: { donatedAt: 'desc' },
        select: { donatedAt: true },
      }),
    ]);

    return {
      totalDonations,
      totalUnits: totalUnits._sum.units ?? 0,
      lastDonation: lastDonation?.donatedAt ?? null,
    };
  }
}
