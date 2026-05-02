import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BloodGroup,
  BranchRole,
  FoundationRole,
  Prisma,
  StockAction,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';

type ListStockLogOptions = {
  branchId?: string;
  bloodGroup?: BloodGroup;
  action?: StockAction;
  referenceId?: string;
  page: number;
  limit: number;
};

const stockLogInclude = {
  branch: {
    select: {
      id: true,
      foundationId: true,
      name: true,
      division: true,
      district: true,
    },
  },
  performedByUser: {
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
} satisfies Prisma.StockLogInclude;

@Injectable()
export class StockLogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(actor: AuthUser, options: ListStockLogOptions) {
    if (options.branchId) {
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

    const where: Prisma.StockLogWhereInput = {
      branchId: options.branchId,
      bloodGroup: options.bloodGroup,
      action: options.action,
      referenceId: options.referenceId,
    };

    if (!options.branchId) {
      const scopeWhere = this.buildScopeWhere(actor);
      if (scopeWhere) {
        Object.assign(where, scopeWhere);
      }
    }

    const skip = (options.page - 1) * options.limit;

    const [data, total] = await Promise.all([
      this.prisma.stockLog.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'desc' }],
        include: stockLogInclude,
      }),
      this.prisma.stockLog.count({ where }),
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
    if (this.isAdmin(actor.role)) {
      const log = await this.prisma.stockLog.findUnique({
        where: { id },
        include: stockLogInclude,
      });

      if (!log) {
        throw new NotFoundException('Stock log not found.');
      }

      return log;
    }

    const scopeWhere = this.buildScopeWhere(actor);

    const log = await this.prisma.stockLog.findFirst({
      where: {
        id,
        ...(scopeWhere ?? {}),
      },
      include: stockLogInclude,
    });

    if (log) {
      return log;
    }

    const exists = await this.prisma.stockLog.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!exists) {
      throw new NotFoundException('Stock log not found.');
    }

    throw new ForbiddenException(
      'You can access stock logs only for authorized branches.',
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
        'You can access stock logs only for foundations that you own.',
      );
      return;
    }

    const actorBranchRoles = this.readBranchRolesForActor(actor.role);
    if (actorBranchRoles.length === 0) {
      throw new ForbiddenException('You do not have permission to access stock logs.');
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
        'You can access stock logs only for branches assigned to you.',
      );
    }
  }

  private buildScopeWhere(actor: AuthUser): Prisma.StockLogWhereInput | undefined {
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
      throw new ForbiddenException('You do not have permission to access stock logs.');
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
}
