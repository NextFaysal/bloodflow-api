import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BatchStatus,
  BloodGroup,
  BranchRole,
  FoundationRole,
  Prisma,
  StockAction,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateBloodBatchDto } from './dto/create-blood-batch.dto';
import { DiscardBloodBatchDto } from './dto/discard-blood-batch.dto';
import { ExpireBloodBatchDto } from './dto/expire-blood-batch.dto';
import { UseBloodBatchDto } from './dto/use-blood-batch.dto';

type ListBatchesOptions = {
  inventoryId?: string;
  branchId?: string;
  bloodGroup?: BloodGroup;
  status?: BatchStatus;
  expiringInDays?: number;
  page: number;
  limit: number;
};

const batchInclude = {
  inventory: {
    select: {
      id: true,
      branchId: true,
      bloodGroup: true,
      units: true,
      minStock: true,
    },
  },
  branch: {
    select: {
      id: true,
      foundationId: true,
      name: true,
      division: true,
      district: true,
      isActive: true,
    },
  },
} satisfies Prisma.BloodBatchInclude;

@Injectable()
export class BloodBatchService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateBloodBatchDto, actor: AuthUser) {
    const inventory = await this.prisma.bloodInventory.findUnique({
      where: { id: dto.inventoryId },
      include: {
        branch: {
          select: {
            id: true,
            foundationId: true,
            isActive: true,
          },
        },
      },
    });

    if (!inventory) {
      throw new NotFoundException('Inventory not found.');
    }

    if (!inventory.branch.isActive) {
      throw new BadRequestException('Cannot create batch for an inactive branch.');
    }

    await this.assertCanManageBranch(
      inventory.branch.id,
      inventory.branch.foundationId,
      actor,
      [BranchRole.MANAGER, BranchRole.STAFF],
      'create blood batches',
    );

    const collectedAt = new Date(dto.collectedAt);
    const expiresAt = new Date(dto.expiresAt);

    if (Number.isNaN(collectedAt.getTime()) || Number.isNaN(expiresAt.getTime())) {
      throw new BadRequestException('Invalid collectedAt or expiresAt datetime.');
    }

    if (expiresAt <= collectedAt) {
      throw new BadRequestException('expiresAt must be after collectedAt.');
    }

    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.bloodBatch.create({
        data: {
          inventoryId: inventory.id,
          branchId: inventory.branchId,
          bloodGroup: inventory.bloodGroup,
          units: dto.units,
          donorId: dto.donorId,
          collectedAt,
          expiresAt,
          status: BatchStatus.AVAILABLE,
          notes: dto.notes,
          createdBy: actor.sub,
        },
      });

      await tx.bloodInventory.update({
        where: { id: inventory.id },
        data: {
          units: {
            increment: dto.units,
          },
        },
      });

      await tx.stockLog.create({
        data: {
          branchId: inventory.branchId,
          bloodGroup: inventory.bloodGroup,
          units: dto.units,
          action: StockAction.STOCK_IN,
          referenceId: batch.id,
          performedBy: actor.sub,
          notes: dto.notes,
        },
      });

      const created = await tx.bloodBatch.findUnique({
        where: { id: batch.id },
        include: batchInclude,
      });

      if (!created) {
        throw new NotFoundException('Batch was created but could not be reloaded.');
      }

      return created;
    });
  }

  async list(actor: AuthUser, options: ListBatchesOptions) {
    if (options.inventoryId) {
      const inventory = await this.prisma.bloodInventory.findUnique({
        where: { id: options.inventoryId },
        include: {
          branch: {
            select: {
              id: true,
              foundationId: true,
            },
          },
        },
      });

      if (!inventory) {
        throw new NotFoundException('Inventory not found.');
      }

      if (options.branchId && options.branchId !== inventory.branchId) {
        throw new BadRequestException('branchId does not match provided inventoryId.');
      }

      await this.assertCanReadBranch(
        inventory.branch.id,
        inventory.branch.foundationId,
        actor,
      );
    } else if (options.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: options.branchId },
        select: {
          id: true,
          foundationId: true,
        },
      });

      if (!branch) {
        throw new NotFoundException('Branch not found.');
      }

      await this.assertCanReadBranch(branch.id, branch.foundationId, actor);
    }

    const where: Prisma.BloodBatchWhereInput = {
      inventoryId: options.inventoryId,
      branchId: options.branchId,
      bloodGroup: options.bloodGroup,
      status: options.status,
    };

    if (options.expiringInDays) {
      where.expiresAt = {
        lte: new Date(Date.now() + options.expiringInDays * 24 * 60 * 60 * 1000),
      };
    }

    if (!options.inventoryId && !options.branchId) {
      const scopeWhere = this.buildScopeWhere(actor);
      if (scopeWhere) {
        Object.assign(where, scopeWhere);
      }
    }

    const skip = (options.page - 1) * options.limit;

    const [data, total] = await Promise.all([
      this.prisma.bloodBatch.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ expiresAt: 'asc' }, { createdAt: 'desc' }],
        include: batchInclude,
      }),
      this.prisma.bloodBatch.count({ where }),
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
    return this.getReadableBatchOrThrow(id, actor);
  }

  async use(id: string, dto: UseBloodBatchDto, actor: AuthUser) {
    const batch = await this.getBatchForMutationOrThrow(id);

    if (
      batch.status === BatchStatus.EXPIRED ||
      batch.status === BatchStatus.DISCARDED ||
      batch.status === BatchStatus.USED
    ) {
      throw new BadRequestException(
        `Cannot use batch with status ${batch.status}.`,
      );
    }

    await this.assertCanManageBranch(
      batch.branchId,
      batch.branch.foundationId,
      actor,
      [BranchRole.MANAGER, BranchRole.STAFF],
      'consume blood units',
    );

    const remaining = this.remainingUnits(batch.units, batch.unitsUsed);
    if (dto.units > remaining) {
      throw new BadRequestException(
        `Requested units exceed remaining stock in this batch. Remaining: ${remaining}.`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const inventory = await tx.bloodInventory.findUnique({
        where: { id: batch.inventoryId },
        select: { id: true, units: true },
      });

      if (!inventory || inventory.units < dto.units) {
        throw new BadRequestException(
          'Inventory does not have enough units for this operation.',
        );
      }

      const newUsed = batch.unitsUsed + dto.units;
      const newRemaining = batch.units - newUsed;
      const nextStatus =
        newRemaining === 0
          ? BatchStatus.USED
          : batch.status === BatchStatus.RESERVED
            ? BatchStatus.RESERVED
            : BatchStatus.AVAILABLE;

      const updated = await tx.bloodBatch.update({
        where: { id: batch.id },
        data: {
          unitsUsed: {
            increment: dto.units,
          },
          status: nextStatus,
          notes: dto.notes ?? batch.notes,
        },
        include: batchInclude,
      });

      await tx.bloodInventory.update({
        where: { id: batch.inventoryId },
        data: {
          units: {
            decrement: dto.units,
          },
        },
      });

      await tx.stockLog.create({
        data: {
          branchId: batch.branchId,
          bloodGroup: batch.bloodGroup,
          units: -dto.units,
          action: StockAction.STOCK_OUT,
          referenceId: batch.id,
          performedBy: actor.sub,
          notes: dto.notes,
        },
      });

      return updated;
    });
  }

  async discard(id: string, dto: DiscardBloodBatchDto, actor: AuthUser) {
    const batch = await this.getBatchForMutationOrThrow(id);

    if (
      batch.status === BatchStatus.EXPIRED ||
      batch.status === BatchStatus.DISCARDED ||
      batch.status === BatchStatus.USED
    ) {
      throw new BadRequestException(
        `Cannot discard batch with status ${batch.status}.`,
      );
    }

    await this.assertCanManageBranch(
      batch.branchId,
      batch.branch.foundationId,
      actor,
      [BranchRole.MANAGER, BranchRole.STAFF],
      'discard blood units',
    );

    const remaining = this.remainingUnits(batch.units, batch.unitsUsed);
    const discardUnits = dto.units ?? remaining;

    if (discardUnits <= 0) {
      throw new BadRequestException('No remaining units to discard.');
    }

    if (discardUnits > remaining) {
      throw new BadRequestException(
        `Discard units exceed remaining stock in this batch. Remaining: ${remaining}.`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const inventory = await tx.bloodInventory.findUnique({
        where: { id: batch.inventoryId },
        select: { id: true, units: true },
      });

      if (!inventory || inventory.units < discardUnits) {
        throw new BadRequestException(
          'Inventory does not have enough units for this operation.',
        );
      }

      const newUsed = batch.unitsUsed + discardUnits;
      const newRemaining = batch.units - newUsed;
      const nextStatus = newRemaining === 0 ? BatchStatus.DISCARDED : BatchStatus.AVAILABLE;

      const updated = await tx.bloodBatch.update({
        where: { id: batch.id },
        data: {
          unitsUsed: {
            increment: discardUnits,
          },
          status: nextStatus,
          notes: dto.notes ?? batch.notes,
        },
        include: batchInclude,
      });

      await tx.bloodInventory.update({
        where: { id: batch.inventoryId },
        data: {
          units: {
            decrement: discardUnits,
          },
        },
      });

      await tx.stockLog.create({
        data: {
          branchId: batch.branchId,
          bloodGroup: batch.bloodGroup,
          units: -discardUnits,
          action: StockAction.DISCARDED,
          referenceId: batch.id,
          performedBy: actor.sub,
          notes: dto.notes,
        },
      });

      return updated;
    });
  }

  async expire(id: string, dto: ExpireBloodBatchDto, actor: AuthUser) {
    const batch = await this.getBatchForMutationOrThrow(id);

    if (batch.status === BatchStatus.EXPIRED) {
      throw new BadRequestException('Batch is already marked as EXPIRED.');
    }

    if (batch.status === BatchStatus.DISCARDED || batch.status === BatchStatus.USED) {
      throw new BadRequestException(`Cannot expire batch with status ${batch.status}.`);
    }

    await this.assertCanManageBranch(
      batch.branchId,
      batch.branch.foundationId,
      actor,
      [BranchRole.MANAGER, BranchRole.STAFF],
      'expire blood batches',
    );

    const remaining = this.remainingUnits(batch.units, batch.unitsUsed);
    if (remaining <= 0) {
      throw new BadRequestException('No remaining units left to expire.');
    }

    return this.prisma.$transaction(async (tx) => {
      const inventory = await tx.bloodInventory.findUnique({
        where: { id: batch.inventoryId },
        select: { id: true, units: true },
      });

      if (!inventory || inventory.units < remaining) {
        throw new BadRequestException(
          'Inventory does not have enough units for this operation.',
        );
      }

      const updated = await tx.bloodBatch.update({
        where: { id: batch.id },
        data: {
          unitsUsed: {
            increment: remaining,
          },
          status: BatchStatus.EXPIRED,
          notes: dto.notes ?? batch.notes,
        },
        include: batchInclude,
      });

      await tx.bloodInventory.update({
        where: { id: batch.inventoryId },
        data: {
          units: {
            decrement: remaining,
          },
        },
      });

      await tx.stockLog.create({
        data: {
          branchId: batch.branchId,
          bloodGroup: batch.bloodGroup,
          units: -remaining,
          action: StockAction.EXPIRED,
          referenceId: batch.id,
          performedBy: actor.sub,
          notes: dto.notes,
        },
      });

      return updated;
    });
  }

  private async getBatchForMutationOrThrow(id: string) {
    const batch = await this.prisma.bloodBatch.findUnique({
      where: { id },
      include: batchInclude,
    });

    if (!batch) {
      throw new NotFoundException('Blood batch not found.');
    }

    return batch;
  }

  private async getReadableBatchOrThrow(id: string, actor: AuthUser) {
    if (this.isAdmin(actor.role)) {
      const batch = await this.prisma.bloodBatch.findUnique({
        where: { id },
        include: batchInclude,
      });

      if (!batch) {
        throw new NotFoundException('Blood batch not found.');
      }

      return batch;
    }

    const scopeWhere = this.buildScopeWhere(actor);
    const batch = await this.prisma.bloodBatch.findFirst({
      where: {
        id,
        ...(scopeWhere ?? {}),
      },
      include: batchInclude,
    });

    if (batch) {
      return batch;
    }

    const exists = await this.prisma.bloodBatch.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!exists) {
      throw new NotFoundException('Blood batch not found.');
    }

    throw new ForbiddenException(
      'You can access blood batches only for authorized branches.',
    );
  }

  private async assertCanReadBranch(
    branchId: string,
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
        'You can access batches only for foundations that you own.',
      );
      return;
    }

    const actorBranchRoles = this.readBranchRolesForActor(actor.role);
    if (actorBranchRoles.length === 0) {
      throw new ForbiddenException('You do not have permission to access batches.');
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
        'You can access batches only for branches assigned to you.',
      );
    }
  }

  private buildScopeWhere(actor: AuthUser): Prisma.BloodBatchWhereInput | undefined {
    if (this.isAdmin(actor.role)) {
      return undefined;
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      return {
        branch: {
          foundation: {
            members: {
              some: {
                userId: actor.sub,
                role: FoundationRole.OWNER,
              },
            },
          },
        },
      };
    }

    const actorBranchRoles = this.readBranchRolesForActor(actor.role);
    if (actorBranchRoles.length === 0) {
      throw new ForbiddenException('You do not have permission to access batches.');
    }

    return {
      branch: {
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
    };
  }

  private async assertCanManageBranch(
    branchId: string,
    foundationId: string,
    actor: AuthUser,
    requiredRoles: BranchRole[],
    action: string,
  ) {
    if (this.isAdmin(actor.role)) {
      return;
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(
        foundationId,
        actor.sub,
        `You can ${action} only for foundations that you own.`,
      );
      return;
    }

    const actorWriteRoles = this.writeBranchRolesForActor(actor.role);
    const effectiveRequiredRoles = requiredRoles.filter((role) =>
      actorWriteRoles.includes(role),
    );

    if (effectiveRequiredRoles.length === 0) {
      throw new ForbiddenException(`You do not have permission to ${action}.`);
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
        `You can ${action} only for branches assigned to you.`,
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

  private remainingUnits(units: number, unitsUsed: number): number {
    return Math.max(units - unitsUsed, 0);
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
