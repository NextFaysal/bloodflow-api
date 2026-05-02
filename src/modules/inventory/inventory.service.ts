import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BloodGroup,
  BranchRole,
  FoundationRole,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateInventoryDto } from './dto/create-inventory.dto';
import { UpdateInventoryDto } from './dto/update-inventory.dto';

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateInventoryDto, actor: AuthUser) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: dto.branchId },
      select: {
        id: true,
        foundationId: true,
      },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found.');
    }

    await this.assertCanAccessBranch(
      branch.id,
      branch.foundationId,
      actor,
      'write',
    );

    try {
      return await this.prisma.bloodInventory.create({
        data: {
          branchId: dto.branchId,
          bloodGroup: dto.bloodGroup,
          units: dto.units ?? 0,
          minStock: dto.minStock ?? 5,
        },
        include: {
          branch: {
            include: {
              foundation: true,
            },
          },
          _count: {
            select: {
              batches: true,
            },
          },
        },
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(
    actor: AuthUser,
    branchId?: string,
    bloodGroup?: BloodGroup,
  ) {
    if (branchId) {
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

      await this.assertCanAccessBranch(
        branch.id,
        branch.foundationId,
        actor,
        'read',
      );
    } else {
      this.assertRoleCanAccessInventory(actor, 'read');
    }

    const scope = this.buildScopeWhere(actor, 'read');

    return this.prisma.bloodInventory.findMany({
      where: {
        ...scope,
        branchId,
        bloodGroup,
      },
      orderBy: [{ branchId: 'asc' }, { bloodGroup: 'asc' }],
      include: {
        branch: {
          include: {
            foundation: true,
          },
        },
        _count: {
          select: {
            batches: true,
          },
        },
      },
    });
  }

  async findById(id: string, actor: AuthUser) {
    return this.getScopedInventoryById(id, actor, 'read');
  }

  async update(id: string, dto: UpdateInventoryDto, actor: AuthUser) {
    const inventory = await this.getScopedInventoryById(id, actor, 'write');

    try {
      return await this.prisma.bloodInventory.update({
        where: { id: inventory.id },
        data: {
          units: dto.units,
          minStock: dto.minStock,
        },
        include: {
          branch: {
            include: {
              foundation: true,
            },
          },
          _count: {
            select: {
              batches: true,
            },
          },
        },
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async remove(id: string, actor: AuthUser) {
    const inventory = await this.getScopedInventoryById(id, actor, 'write');

    if (inventory._count.batches > 0) {
      throw new BadRequestException(
        'Cannot delete inventory that still has batch records.',
      );
    }

    await this.prisma.bloodInventory.delete({
      where: { id: inventory.id },
    });

    return {
      id: inventory.id,
      deleted: true,
    };
  }

  private async getScopedInventoryById(
    id: string,
    actor: AuthUser,
    mode: 'read' | 'write',
  ) {
    const inventory = await this.prisma.bloodInventory.findUnique({
      where: { id },
      include: {
        branch: {
          include: {
            foundation: true,
          },
        },
        _count: {
          select: {
            batches: true,
          },
        },
      },
    });

    if (!inventory) {
      throw new NotFoundException('Inventory not found.');
    }

    await this.assertCanAccessBranch(
      inventory.branch.id,
      inventory.branch.foundationId,
      actor,
      mode,
    );

    return inventory;
  }

  private async assertCanAccessBranch(
    branchId: string,
    foundationId: string,
    actor: AuthUser,
    mode: 'read' | 'write',
  ): Promise<void> {
    if (this.isAdmin(actor.role)) {
      return;
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      const membership = await this.prisma.foundationMember.findFirst({
        where: {
          foundationId,
          userId: actor.sub,
          role: FoundationRole.OWNER,
        },
        select: { id: true },
      });

      if (!membership) {
        throw new ForbiddenException(
          this.scopeErrorMessage(mode, 'foundation-owner'),
        );
      }

      return;
    }

    const branchRoles =
      mode === 'read'
        ? this.readBranchRolesForActor(actor.role)
        : this.writeBranchRolesForActor(actor.role);

    if (branchRoles.length === 0) {
      throw new ForbiddenException(this.scopeErrorMessage(mode, 'generic'));
    }

    const branchMembership = await this.prisma.branchMember.findFirst({
      where: {
        branchId,
        userId: actor.sub,
        isActive: true,
        role: {
          in: branchRoles,
        },
      },
      select: {
        id: true,
      },
    });

    if (!branchMembership) {
      throw new ForbiddenException(this.scopeErrorMessage(mode, 'branch-member'));
    }
  }

  private buildScopeWhere(
    actor: AuthUser,
    mode: 'read' | 'write',
  ): Prisma.BloodInventoryWhereInput | undefined {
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

    const branchRoles =
      mode === 'read'
        ? this.readBranchRolesForActor(actor.role)
        : this.writeBranchRolesForActor(actor.role);

    if (branchRoles.length === 0) {
      throw new ForbiddenException(this.scopeErrorMessage(mode, 'generic'));
    }

    return {
      branch: {
        members: {
          some: {
            userId: actor.sub,
            isActive: true,
            role: {
              in: branchRoles,
            },
          },
        },
      },
    };
  }

  private assertRoleCanAccessInventory(
    actor: AuthUser,
    mode: 'read' | 'write',
  ): void {
    if (this.isAdmin(actor.role) || actor.role === UserRole.FOUNDATION_OWNER) {
      return;
    }

    const branchRoles =
      mode === 'read'
        ? this.readBranchRolesForActor(actor.role)
        : this.writeBranchRolesForActor(actor.role);

    if (branchRoles.length === 0) {
      throw new ForbiddenException(this.scopeErrorMessage(mode, 'generic'));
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

  private scopeErrorMessage(
    mode: 'read' | 'write',
    reason: 'foundation-owner' | 'branch-member' | 'generic',
  ): string {
    if (reason === 'foundation-owner') {
      return mode === 'read'
        ? 'You can access inventory only for foundations that you own.'
        : 'You can manage inventory only for foundations that you own.';
    }

    if (reason === 'branch-member') {
      return mode === 'read'
        ? 'You can access inventory only for branches assigned to you.'
        : 'You can manage inventory only for branches assigned to you.';
    }

    return mode === 'read'
      ? 'You do not have permission to access inventory.'
      : 'You do not have permission to manage inventory.';
  }

  private rethrowKnownErrors(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new BadRequestException(
          'Inventory already exists for this branch and blood group.',
        );
      }

      if (error.code === 'P2003') {
        throw new BadRequestException('Invalid relation reference in request payload.');
      }
    }

    throw error;
  }
}
