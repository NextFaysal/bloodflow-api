import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PointAction,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { badgeLevelForPoints } from '../auth/auth.utils';
import { AuthUser } from '../auth/types/auth-user.type';
import { ScanQrDto } from './dto/scan-qr.dto';

type ListScansOptions = {
  mine: boolean;
  as: 'donor' | 'scanner';
  donorId?: string;
  scannedById?: string;
  requestId?: string;
  page: number;
  limit: number;
};

const QR_VERIFICATION_POINTS = 15;

const userPreviewSelect = {
  id: true,
  slug: true,
  role: true,
  blood: true,
  isActive: true,
  isBanned: true,
  qrCode: true,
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
} satisfies Prisma.UserSelect;

const scanInclude = {
  donor: {
    select: userPreviewSelect,
  },
  scannedBy: {
    select: {
      id: true,
      slug: true,
      role: true,
      profile: {
        select: {
          name: true,
          profileImage: true,
        },
      },
    },
  },
  request: {
    select: {
      id: true,
      slug: true,
      title: true,
      blood: true,
      status: true,
      creatorId: true,
    },
  },
} satisfies Prisma.DonorQrScanInclude;

@Injectable()
export class QrService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyCard(actor: AuthUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.sub },
      select: {
        id: true,
        slug: true,
        role: true,
        blood: true,
        qrCode: true,
        createdAt: true,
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
        rewardAccount: {
          select: {
            totalPoints: true,
            badgeLevel: true,
            teamRank: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    return {
      ...user,
      qrPayload: {
        code: user.qrCode,
      },
    };
  }

  async findDonorByQrCode(qrCode: string, actor: AuthUser) {
    if (!this.isAdminOrStaff(actor.role)) {
      throw new ForbiddenException('Only admin/branch staff can verify donor QR.');
    }

    const donor = await this.prisma.user.findUnique({
      where: {
        qrCode,
      },
      select: userPreviewSelect,
    });

    if (!donor) {
      throw new NotFoundException('Invalid QR code.');
    }

    const [lastDonation, lastScan] = await Promise.all([
      this.prisma.donationHistory.findFirst({
        where: {
          donorId: donor.id,
        },
        orderBy: {
          donatedAt: 'desc',
        },
        select: {
          id: true,
          requestId: true,
          donatedAt: true,
          bloodGroup: true,
          units: true,
        },
      }),
      this.prisma.donorQrScan.findFirst({
        where: {
          donorId: donor.id,
        },
        orderBy: {
          scannedAt: 'desc',
        },
        include: {
          scannedBy: {
            select: {
              id: true,
              slug: true,
              profile: {
                select: {
                  name: true,
                },
              },
            },
          },
          request: {
            select: {
              id: true,
              slug: true,
              title: true,
            },
          },
        },
      }),
    ]);

    return {
      donor,
      lastDonation,
      lastScan,
    };
  }

  async scan(actor: AuthUser, dto: ScanQrDto) {
    if (!this.isAdminOrStaff(actor.role)) {
      throw new ForbiddenException('Only admin/branch staff can scan donor QR.');
    }

    const qrCode = dto.qrCode.trim();
    const requestId = dto.requestId?.trim();

    if (qrCode.length === 0) {
      throw new BadRequestException('qrCode is required.');
    }

    const donor = await this.prisma.user.findUnique({
      where: {
        qrCode,
      },
      select: {
        id: true,
        isActive: true,
        isBanned: true,
      },
    });

    if (!donor) {
      throw new NotFoundException('Invalid QR code.');
    }

    if (donor.id === actor.sub) {
      throw new BadRequestException('You cannot scan your own donor QR card.');
    }

    if (!donor.isActive || donor.isBanned) {
      throw new ForbiddenException('This donor account is not eligible for verification.');
    }

    if (requestId) {
      await this.assertRequestExists(requestId);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      let pointsAwarded = 0;
      let pointsMessage = requestId
        ? 'QR scan recorded for this donation event.'
        : 'QR scan recorded without donation request link.';

      if (requestId) {
        const [donationEvent, existingAwardedScan, existingPointTx] = await Promise.all([
          tx.donationHistory.findFirst({
            where: {
              donorId: donor.id,
              requestId,
            },
            select: {
              id: true,
            },
          }),
          tx.donorQrScan.findFirst({
            where: {
              donorId: donor.id,
              requestId,
              pointsAwarded: {
                gt: 0,
              },
            },
            select: {
              id: true,
            },
          }),
          tx.pointTransaction.findFirst({
            where: {
              userId: donor.id,
              action: PointAction.QR_VERIFICATION,
              referenceId: requestId,
            },
            select: {
              id: true,
            },
          }),
        ]);

        if (!donationEvent) {
          pointsMessage =
            'QR scan recorded, but no verified donation event exists for this request, so points were not awarded.';
        } else if (existingAwardedScan || existingPointTx) {
          pointsMessage =
            'QR scan recorded. Points were already awarded for this donation event.';
        } else {
          const rewardAccount = await tx.rewardAccount.findUnique({
            where: {
              userId: donor.id,
            },
            select: {
              id: true,
              totalPoints: true,
            },
          });

          if (rewardAccount) {
            const newTotal = rewardAccount.totalPoints + QR_VERIFICATION_POINTS;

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
                userId: donor.id,
                action: PointAction.QR_VERIFICATION,
                points: QR_VERIFICATION_POINTS,
                referenceId: requestId,
                notes: 'Donor verified via QR scan by hospital/branch staff.',
              },
            });

            pointsAwarded = QR_VERIFICATION_POINTS;
            pointsMessage = 'QR scan recorded and verification points awarded.';
          } else {
            pointsMessage =
              'QR scan recorded, but donor reward account is missing, so points were not awarded.';
          }
        }
      } else {
        pointsMessage =
          'QR scan recorded without requestId. Link a donation request to award verification points.';
      }

      const scan = await tx.donorQrScan.create({
        data: {
          donorId: donor.id,
          scannedById: actor.sub,
          requestId,
          pointsAwarded,
        },
        include: scanInclude,
      });

      return {
        scan,
        pointsAwarded,
        pointsMessage,
      };
    });

    return result;
  }

  async listScans(actor: AuthUser, options: ListScansOptions) {
    const skip = (options.page - 1) * options.limit;
    const where: Prisma.DonorQrScanWhereInput = {
      requestId: options.requestId,
    };

    if (options.mine) {
      if (options.as === 'scanner') {
        where.scannedById = actor.sub;
      } else {
        where.donorId = actor.sub;
      }
    } else {
      if (!this.isAdminOrStaff(actor.role)) {
        throw new ForbiddenException('You can only view your own QR scan logs.');
      }

      if (options.donorId) {
        where.donorId = options.donorId;
      }

      if (options.scannedById) {
        where.scannedById = options.scannedById;
      }
    }

    const [data, total] = await Promise.all([
      this.prisma.donorQrScan.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ scannedAt: 'desc' }],
        include: scanInclude,
      }),
      this.prisma.donorQrScan.count({ where }),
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

  private async assertRequestExists(requestId: string): Promise<void> {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
      },
    });

    if (!request) {
      throw new NotFoundException('Blood request not found.');
    }
  }

  private isAdminOrStaff(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF ||
      role === UserRole.BRANCH_MANAGER ||
      role === UserRole.BRANCH_STAFF
    );
  }
}
