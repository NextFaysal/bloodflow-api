import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BranchRole,
  FoundationRole,
  Prisma,
  StockAction,
  TransferStatus,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateStockTransferDto } from './dto/create-stock-transfer.dto';

type TransferDirection = 'all' | 'incoming' | 'outgoing';

type ListTransfersOptions = {
  status?: TransferStatus;
  branchId?: string;
  direction: TransferDirection;
  page: number;
  limit: number;
};

const transferInclude = {
  fromBranch: {
    select: {
      id: true,
      foundationId: true,
      name: true,
      division: true,
      district: true,
    },
  },
  toBranch: {
    select: {
      id: true,
      foundationId: true,
      name: true,
      division: true,
      district: true,
    },
  },
  requester: {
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
  approver: {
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
  receiver: {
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
} satisfies Prisma.StockTransferInclude;

type StockTransferWithRelations = Prisma.StockTransferGetPayload<{
  include: typeof transferInclude;
}>;

@Injectable()
export class StockTransferService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateStockTransferDto, actor: AuthUser) {
    if (dto.fromBranchId === dto.toBranchId) {
      throw new BadRequestException(
        'Source and destination branch must be different.',
      );
    }

    const [fromBranch, toBranch] = await Promise.all([
      this.prisma.branch.findUnique({
        where: { id: dto.fromBranchId },
        select: {
          id: true,
          foundationId: true,
          isActive: true,
        },
      }),
      this.prisma.branch.findUnique({
        where: { id: dto.toBranchId },
        select: {
          id: true,
          foundationId: true,
          isActive: true,
        },
      }),
    ]);

    if (!fromBranch) {
      throw new NotFoundException('Source branch not found.');
    }

    if (!toBranch) {
      throw new NotFoundException('Destination branch not found.');
    }

    if (!fromBranch.isActive || !toBranch.isActive) {
      throw new BadRequestException(
        'Both source and destination branches must be active.',
      );
    }

    if (fromBranch.foundationId !== toBranch.foundationId) {
      throw new BadRequestException(
        'Stock transfer is allowed only between branches of the same foundation.',
      );
    }

    await this.assertCanRequestTransfer(
      fromBranch.id,
      toBranch.id,
      fromBranch.foundationId,
      actor,
    );

    const sourceInventory = await this.prisma.bloodInventory.findUnique({
      where: {
        branchId_bloodGroup: {
          branchId: dto.fromBranchId,
          bloodGroup: dto.bloodGroup,
        },
      },
      select: {
        id: true,
        units: true,
      },
    });

    if (!sourceInventory || sourceInventory.units < dto.units) {
      throw new BadRequestException(
        'Insufficient stock in source branch inventory for this blood group.',
      );
    }

    return this.prisma.stockTransfer.create({
      data: {
        fromBranchId: dto.fromBranchId,
        toBranchId: dto.toBranchId,
        bloodGroup: dto.bloodGroup,
        units: dto.units,
        status: TransferStatus.REQUESTED,
        requestedBy: actor.sub,
        notes: dto.notes,
      },
      include: transferInclude,
    });
  }

  async list(actor: AuthUser, options: ListTransfersOptions) {
    if (options.direction !== 'all' && !options.branchId) {
      throw new BadRequestException(
        'branchId is required when direction is incoming or outgoing.',
      );
    }

    if (options.branchId) {
      await this.assertCanReadBranch(options.branchId, actor);
    }

    const where: Prisma.StockTransferWhereInput = {
      status: options.status,
    };

    if (options.branchId) {
      if (options.direction === 'incoming') {
        where.toBranchId = options.branchId;
      } else if (options.direction === 'outgoing') {
        where.fromBranchId = options.branchId;
      } else {
        where.OR = [
          { fromBranchId: options.branchId },
          { toBranchId: options.branchId },
        ];
      }
    } else {
      const scopeWhere = this.buildScopeWhere(actor);
      if (scopeWhere) {
        Object.assign(where, scopeWhere);
      }
    }

    const skip = (options.page - 1) * options.limit;

    const [data, total] = await Promise.all([
      this.prisma.stockTransfer.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ requestedAt: 'desc' }],
        include: transferInclude,
      }),
      this.prisma.stockTransfer.count({ where }),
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

  async findById(id: string, actor: AuthUser) {
    return this.getReadableTransferOrThrow(id, actor);
  }

  async approve(id: string, actor: AuthUser) {
    const transfer = await this.getTransferForMutationOrThrow(id);

    if (transfer.status !== TransferStatus.REQUESTED) {
      throw new BadRequestException(
        `Only REQUESTED transfers can be approved. Current status: ${transfer.status}.`,
      );
    }

    await this.assertCanManageBranch(
      transfer.fromBranchId,
      transfer.fromBranch.foundationId,
      actor,
      [BranchRole.MANAGER],
      'approve transfers from this source branch',
    );

    return this.prisma.stockTransfer.update({
      where: { id: transfer.id },
      data: {
        status: TransferStatus.APPROVED,
        approvedBy: actor.sub,
        approvedAt: new Date(),
      },
      include: transferInclude,
    });
  }

  async dispatch(id: string, actor: AuthUser) {
    const transfer = await this.getTransferForMutationOrThrow(id);

    if (transfer.status !== TransferStatus.APPROVED) {
      throw new BadRequestException(
        `Only APPROVED transfers can be dispatched. Current status: ${transfer.status}.`,
      );
    }

    await this.assertCanManageBranch(
      transfer.fromBranchId,
      transfer.fromBranch.foundationId,
      actor,
      [BranchRole.MANAGER, BranchRole.STAFF],
      'dispatch transfers from this source branch',
    );

    return this.prisma.$transaction(async (tx) => {
      const sourceInventory = await tx.bloodInventory.findUnique({
        where: {
          branchId_bloodGroup: {
            branchId: transfer.fromBranchId,
            bloodGroup: transfer.bloodGroup,
          },
        },
        select: {
          id: true,
          units: true,
        },
      });

      if (!sourceInventory || sourceInventory.units < transfer.units) {
        throw new BadRequestException(
          'Insufficient stock in source branch inventory for dispatch.',
        );
      }

      await tx.bloodInventory.update({
        where: { id: sourceInventory.id },
        data: {
          units: {
            decrement: transfer.units,
          },
        },
      });

      await tx.stockLog.create({
        data: {
          branchId: transfer.fromBranchId,
          bloodGroup: transfer.bloodGroup,
          units: -transfer.units,
          action: StockAction.TRANSFER_OUT,
          referenceId: transfer.id,
          performedBy: actor.sub,
          notes: transfer.notes ?? undefined,
        },
      });

      return tx.stockTransfer.update({
        where: { id: transfer.id },
        data: {
          status: TransferStatus.IN_TRANSIT,
        },
        include: transferInclude,
      });
    });
  }

  async receive(id: string, actor: AuthUser) {
    const transfer = await this.getTransferForMutationOrThrow(id);

    if (transfer.status !== TransferStatus.IN_TRANSIT) {
      throw new BadRequestException(
        `Only IN_TRANSIT transfers can be received. Current status: ${transfer.status}.`,
      );
    }

    await this.assertCanManageBranch(
      transfer.toBranchId,
      transfer.toBranch.foundationId,
      actor,
      [BranchRole.MANAGER, BranchRole.STAFF],
      'receive transfers for this destination branch',
    );

    return this.prisma.$transaction(async (tx) => {
      await tx.bloodInventory.upsert({
        where: {
          branchId_bloodGroup: {
            branchId: transfer.toBranchId,
            bloodGroup: transfer.bloodGroup,
          },
        },
        create: {
          branchId: transfer.toBranchId,
          bloodGroup: transfer.bloodGroup,
          units: transfer.units,
        },
        update: {
          units: {
            increment: transfer.units,
          },
        },
      });

      await tx.stockLog.create({
        data: {
          branchId: transfer.toBranchId,
          bloodGroup: transfer.bloodGroup,
          units: transfer.units,
          action: StockAction.TRANSFER_IN,
          referenceId: transfer.id,
          performedBy: actor.sub,
          notes: transfer.notes ?? undefined,
        },
      });

      return tx.stockTransfer.update({
        where: { id: transfer.id },
        data: {
          status: TransferStatus.RECEIVED,
          receivedBy: actor.sub,
          receivedAt: new Date(),
        },
        include: transferInclude,
      });
    });
  }

  async cancel(id: string, actor: AuthUser) {
    const transfer = await this.getTransferForMutationOrThrow(id);

    if (
      transfer.status !== TransferStatus.REQUESTED &&
      transfer.status !== TransferStatus.APPROVED
    ) {
      throw new BadRequestException(
        `Only REQUESTED or APPROVED transfers can be cancelled. Current status: ${transfer.status}.`,
      );
    }

    if (actor.sub !== transfer.requestedBy) {
      await this.assertCanManageBranch(
        transfer.fromBranchId,
        transfer.fromBranch.foundationId,
        actor,
        [BranchRole.MANAGER],
        'cancel transfers from this source branch',
      );
    }

    return this.prisma.stockTransfer.update({
      where: { id: transfer.id },
      data: {
        status: TransferStatus.CANCELLED,
      },
      include: transferInclude,
    });
  }

  private async getTransferForMutationOrThrow(id: string) {
    const transfer = await this.prisma.stockTransfer.findUnique({
      where: { id },
      include: transferInclude,
    });

    if (!transfer) {
      throw new NotFoundException('Stock transfer not found.');
    }

    return transfer;
  }

  private async getReadableTransferOrThrow(id: string, actor: AuthUser) {
    if (this.isAdmin(actor.role)) {
      const transfer = await this.prisma.stockTransfer.findUnique({
        where: { id },
        include: transferInclude,
      });

      if (!transfer) {
        throw new NotFoundException('Stock transfer not found.');
      }

      return transfer;
    }

    const scopeWhere = this.buildScopeWhere(actor);

    const transfer = await this.prisma.stockTransfer.findFirst({
      where: {
        id,
        ...(scopeWhere ?? {}),
      },
      include: transferInclude,
    });

    if (transfer) {
      return transfer;
    }

    const exists = await this.prisma.stockTransfer.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!exists) {
      throw new NotFoundException('Stock transfer not found.');
    }

    throw new ForbiddenException(
      'You can access stock transfers only for branches assigned to you.',
    );
  }

  private async assertCanReadBranch(branchId: string, actor: AuthUser) {
    if (this.isAdmin(actor.role)) {
      return;
    }

    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: {
        id: true,
        foundationId: true,
      },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found.');
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(
        branch.foundationId,
        actor.sub,
        'You can access transfers only for foundations that you own.',
      );
      return;
    }

    const actorBranchRoles = this.readBranchRolesForActor(actor.role);
    if (actorBranchRoles.length === 0) {
      throw new ForbiddenException(
        'You do not have permission to access stock transfers.',
      );
    }

    const membership = await this.prisma.branchMember.findFirst({
      where: {
        branchId,
        userId: actor.sub,
        isActive: true,
        role: {
          in: actorBranchRoles,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new ForbiddenException(
        'You can access transfers only for branches assigned to you.',
      );
    }
  }

  private buildScopeWhere(
    actor: AuthUser,
  ): Prisma.StockTransferWhereInput | undefined {
    if (this.isAdmin(actor.role)) {
      return undefined;
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      return {
        OR: [
          {
            fromBranch: {
              foundation: {
                members: {
                  some: {
                    userId: actor.sub,
                    role: FoundationRole.OWNER,
                  },
                },
              },
            },
          },
          {
            toBranch: {
              foundation: {
                members: {
                  some: {
                    userId: actor.sub,
                    role: FoundationRole.OWNER,
                  },
                },
              },
            },
          },
        ],
      };
    }

    const actorBranchRoles = this.readBranchRolesForActor(actor.role);
    if (actorBranchRoles.length === 0) {
      throw new ForbiddenException(
        'You do not have permission to access stock transfers.',
      );
    }

    return {
      OR: [
        {
          fromBranch: {
            members: {
              some: {
                userId: actor.sub,
                isActive: true,
                role: {
                  in: actorBranchRoles,
                },
              },
            },
          },
        },
        {
          toBranch: {
            members: {
              some: {
                userId: actor.sub,
                isActive: true,
                role: {
                  in: actorBranchRoles,
                },
              },
            },
          },
        },
      ],
    };
  }

  private async assertCanManageBranch(
    branchId: string,
    foundationId: string,
    actor: AuthUser,
    requiredRoles: BranchRole[],
    actionMessage: string,
  ) {
    if (this.isAdmin(actor.role)) {
      return;
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(
        foundationId,
        actor.sub,
        `You can ${actionMessage} only for foundations that you own.`,
      );
      return;
    }

    const actorWriteRoles = this.writeBranchRolesForActor(actor.role);
    const effectiveRequiredRoles = requiredRoles.filter((role) =>
      actorWriteRoles.includes(role),
    );

    if (effectiveRequiredRoles.length === 0) {
      throw new ForbiddenException(
        `You do not have permission to ${actionMessage}.`,
      );
    }

    const membership = await this.prisma.branchMember.findFirst({
      where: {
        branchId,
        userId: actor.sub,
        isActive: true,
        role: {
          in: effectiveRequiredRoles,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new ForbiddenException(
        `You can ${actionMessage} only for branches assigned to you.`,
      );
    }
  }

  private async assertCanRequestTransfer(
    fromBranchId: string,
    toBranchId: string,
    foundationId: string,
    actor: AuthUser,
  ) {
    if (this.isAdmin(actor.role)) {
      return;
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(
        foundationId,
        actor.sub,
        'You can request stock transfers only for foundations that you own.',
      );
      return;
    }

    const actorWriteRoles = this.writeBranchRolesForActor(actor.role);
    const effectiveRequiredRoles = [BranchRole.MANAGER].filter((role) =>
      actorWriteRoles.includes(role),
    );

    if (effectiveRequiredRoles.length === 0) {
      throw new ForbiddenException(
        'You do not have permission to request stock transfers.',
      );
    }

    const membership = await this.prisma.branchMember.findFirst({
      where: {
        branchId: {
          in: [fromBranchId, toBranchId],
        },
        userId: actor.sub,
        isActive: true,
        role: {
          in: effectiveRequiredRoles,
        },
      },
      select: {
        id: true,
      },
    });

    if (!membership) {
      throw new ForbiddenException(
        'You can request stock transfers only for branches assigned to you.',
      );
    }
  }

  private async assertFoundationOwnership(
    foundationId: string,
    userId: string,
    message: string,
  ) {
    const membership = await this.prisma.foundationMember.findFirst({
      where: {
        foundationId,
        userId,
        role: FoundationRole.OWNER,
      },
      select: { id: true },
    });

    if (!membership) {
      throw new ForbiddenException(message);
    }
  }

  private isAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    );
  }

  private readBranchRolesForActor(role: UserRole): BranchRole[] {
    if (role === UserRole.BRANCH_MANAGER) {
      return [BranchRole.MANAGER];
    }

    if (role === UserRole.BRANCH_STAFF) {
      return [BranchRole.MANAGER, BranchRole.STAFF];
    }

    if (role === UserRole.BRANCH_VOLUNTEER) {
      return [BranchRole.MANAGER, BranchRole.STAFF, BranchRole.VOLUNTEER];
    }

    return [];
  }

  private writeBranchRolesForActor(role: UserRole): BranchRole[] {
    if (role === UserRole.BRANCH_MANAGER) {
      return [BranchRole.MANAGER];
    }

    if (role === UserRole.BRANCH_STAFF) {
      return [BranchRole.MANAGER, BranchRole.STAFF];
    }

    return [];
  }
}
