import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BloodGroup } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

const RARE_GROUPS: BloodGroup[] = [
  BloodGroup.AB_NEG,
  BloodGroup.O_NEG,
  BloodGroup.B_NEG,
];

@Injectable()
export class GuardianService {
  constructor(private readonly prisma: PrismaService) {}

  async joinWatchlist(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        blood: true,
        profile: { select: { district: true } },
      },
    });

    if (!user || !user.profile) {
      throw new NotFoundException('User profile not found.');
    }

    if (!RARE_GROUPS.includes(user.blood)) {
      throw new ConflictException(
        `Guardian watchlist is only available for rare blood groups (${RARE_GROUPS.join(', ')}).`,
      );
    }

    const existing = await this.prisma.guardianWatchlist.findUnique({
      where: { userId },
    });

    if (existing) {
      // Reactivate if it was deactivated
      return this.prisma.guardianWatchlist.update({
        where: { userId },
        data: { isActive: true },
      });
    }

    return this.prisma.guardianWatchlist.create({
      data: {
        userId,
        bloodGroup: user.blood,
        district: user.profile.district,
        isActive: true,
      },
    });
  }

  async leaveWatchlist(userId: string) {
    const existing = await this.prisma.guardianWatchlist.findUnique({
      where: { userId },
    });

    if (!existing) {
      throw new NotFoundException('You are not on the guardian watchlist.');
    }

    return this.prisma.guardianWatchlist.update({
      where: { userId },
      data: { isActive: false },
    });
  }

  async getMyStatus(userId: string) {
    const watchlist = await this.prisma.guardianWatchlist.findUnique({
      where: { userId },
    });

    return {
      isActive: watchlist?.isActive ?? false,
      details: watchlist,
    };
  }

  async getGuardiansForRequest(bloodGroup: BloodGroup, district: string) {
    return this.prisma.guardianWatchlist.findMany({
      where: {
        bloodGroup,
        district,
        isActive: true,
      },
      include: {
        user: {
          select: {
            id: true,
            slug: true,
            profile: {
              select: {
                name: true,
                profileImage: true,
              },
            },
          },
        },
      },
    });
  }
}
