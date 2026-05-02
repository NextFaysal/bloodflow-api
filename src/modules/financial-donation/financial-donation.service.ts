import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateFinancialDonationDto } from './dto/create-financial-donation.dto';
import { UpdateFinancialDonationStatusDto } from './dto/update-financial-donation-status.dto';

type ListFinancialDonationOptions = {
  mine: boolean;
  status?: PaymentStatus;
  userId?: string;
  page: number;
  limit: number;
};

const userPreviewSelect = {
  id: true,
  slug: true,
  role: true,
  profile: {
    select: {
      name: true,
      profileImage: true,
      division: true,
      district: true,
    },
  },
} satisfies Prisma.UserSelect;

@Injectable()
export class FinancialDonationService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actor: AuthUser, dto: CreateFinancialDonationDto) {
    try {
      return await this.prisma.financialDonation.create({
        data: {
          userId: actor.sub,
          amount: dto.amount,
          method: dto.method,
          status: PaymentStatus.PENDING,
          transactionId: dto.transactionId?.trim(),
        },
        include: {
          user: {
            select: userPreviewSelect,
          },
        },
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(actor: AuthUser, options: ListFinancialDonationOptions) {
    const skip = (options.page - 1) * options.limit;
    const where: Prisma.FinancialDonationWhereInput = {
      status: options.status,
    };

    if (!this.isAdmin(actor.role) || options.mine) {
      where.userId = actor.sub;
    } else if (options.userId) {
      where.userId = options.userId;
    }

    const [data, total] = await Promise.all([
      this.prisma.financialDonation.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'desc' }],
        include: {
          user: {
            select: userPreviewSelect,
          },
        },
      }),
      this.prisma.financialDonation.count({ where }),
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
      const donation = await this.prisma.financialDonation.findUnique({
        where: { id },
        include: {
          user: {
            select: userPreviewSelect,
          },
        },
      });

      if (!donation) {
        throw new NotFoundException('Financial donation not found.');
      }

      return donation;
    }

    const donation = await this.prisma.financialDonation.findFirst({
      where: {
        id,
        userId: actor.sub,
      },
      include: {
        user: {
          select: userPreviewSelect,
        },
      },
    });

    if (donation) {
      return donation;
    }

    const exists = await this.prisma.financialDonation.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!exists) {
      throw new NotFoundException('Financial donation not found.');
    }

    throw new ForbiddenException(
      'You do not have access to this financial donation record.',
    );
  }

  async updateStatus(
    id: string,
    actor: AuthUser,
    dto: UpdateFinancialDonationStatusDto,
  ) {
    if (!this.isAdmin(actor.role)) {
      throw new ForbiddenException(
        'Only platform admins can update financial donation status.',
      );
    }

    const existing = await this.prisma.financialDonation.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        transactionId: true,
        donatedAt: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Financial donation not found.');
    }

    if (
      existing.status === PaymentStatus.COMPLETED &&
      dto.status !== PaymentStatus.COMPLETED
    ) {
      throw new BadRequestException(
        'Completed financial donation status cannot be downgraded.',
      );
    }

    const nextTransactionId = dto.transactionId?.trim() ?? existing.transactionId;

    if (dto.status === PaymentStatus.COMPLETED && !nextTransactionId) {
      throw new BadRequestException(
        'transactionId is required to mark donation as COMPLETED.',
      );
    }

    try {
      return await this.prisma.financialDonation.update({
        where: { id },
        data: {
          status: dto.status,
          transactionId: nextTransactionId,
          donatedAt:
            dto.status === PaymentStatus.COMPLETED
              ? (existing.donatedAt ?? new Date())
              : null,
        },
        include: {
          user: {
            select: userPreviewSelect,
          },
        },
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  private isAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    );
  }

  private rethrowKnownErrors(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new ConflictException(
          'A financial donation with this transactionId already exists.',
        );
      }

      if (error.code === 'P2003') {
        throw new BadRequestException('Invalid relation reference in request payload.');
      }
    }

    throw error;
  }
}
