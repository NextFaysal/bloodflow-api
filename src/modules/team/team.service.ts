import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TeamType, UserRole } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateTeamDto } from './dto/create-team.dto';
import { UpdateTeamDto } from './dto/update-team.dto';

type ListTeamsOptions = {
  mine: boolean;
  type?: TeamType;
  division?: string;
  district?: string;
  thana?: string;
  q?: string;
  page: number;
  limit: number;
};

type TeamLeaderboardScope = 'national' | 'division' | 'district';

const userPreviewSelect = {
  id: true,
  slug: true,
  role: true,
  blood: true,
  profile: {
    select: {
      name: true,
      profileImage: true,
      division: true,
      district: true,
    },
  },
} satisfies Prisma.UserSelect;

const teamInclude = {
  creator: {
    select: userPreviewSelect,
  },
  members: {
    orderBy: [{ createdAt: 'asc' }],
    take: 50,
    select: userPreviewSelect,
  },
  _count: {
    select: {
      members: true,
      rewardAccounts: true,
    },
  },
} satisfies Prisma.DonorTeamInclude;

@Injectable()
export class TeamService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actor: AuthUser, dto: CreateTeamDto) {
    const actorRecord = await this.assertActorExists(actor.sub);

    if (actorRecord.teamId) {
      throw new ConflictException(
        'You are already in a team. Leave current team before creating a new team.',
      );
    }

    const slug = dto.slug.trim().toLowerCase();
    const name = dto.name.trim();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const team = await tx.donorTeam.create({
          data: {
            slug,
            name,
            type: dto.type,
            division: this.normalizeNullableText(dto.division),
            district: this.normalizeNullableText(dto.district),
            thana: this.normalizeNullableText(dto.thana),
            createdById: actor.sub,
          },
          select: {
            id: true,
          },
        });

        await tx.user.update({
          where: {
            id: actor.sub,
          },
          data: {
            teamId: team.id,
          },
        });

        await tx.rewardAccount.updateMany({
          where: {
            userId: actor.sub,
          },
          data: {
            teamId: team.id,
          },
        });

        return team;
      });

      return this.getById(created.id, actor);
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(actor: AuthUser, options: ListTeamsOptions) {
    const skip = (options.page - 1) * options.limit;
    const where = this.buildListWhere(actor.sub, options);

    const [data, total] = await Promise.all([
      this.prisma.donorTeam.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ updatedAt: 'desc' }],
        select: {
          id: true,
          slug: true,
          name: true,
          type: true,
          division: true,
          district: true,
          thana: true,
          createdById: true,
          createdAt: true,
          updatedAt: true,
          creator: {
            select: userPreviewSelect,
          },
          _count: {
            select: {
              members: true,
              rewardAccounts: true,
            },
          },
          members: {
            where: {
              id: actor.sub,
            },
            select: {
              id: true,
            },
            take: 1,
          },
        },
      }),
      this.prisma.donorTeam.count({ where }),
    ]);

    return {
      data: data.map((team) => ({
        id: team.id,
        slug: team.slug,
        name: team.name,
        type: team.type,
        division: team.division,
        district: team.district,
        thana: team.thana,
        createdById: team.createdById,
        createdAt: team.createdAt,
        updatedAt: team.updatedAt,
        creator: team.creator,
        _count: team._count,
        currentUserMembership: team.members.length > 0,
      })),
      meta: {
        total,
        page: options.page,
        limit: options.limit,
        totalPages: Math.ceil(total / options.limit),
      },
    };
  }

  async getById(teamId: string, actor: AuthUser) {
    const [team, actorRecord] = await Promise.all([
      this.prisma.donorTeam.findUnique({
        where: { id: teamId },
        include: teamInclude,
      }),
      this.prisma.user.findUnique({
        where: { id: actor.sub },
        select: { teamId: true },
      }),
    ]);

    if (!team) {
      throw new NotFoundException('Team not found.');
    }

    return {
      ...team,
      currentUserMembership: actorRecord?.teamId === team.id,
    };
  }

  async update(teamId: string, actor: AuthUser, dto: UpdateTeamDto) {
    const team = await this.prisma.donorTeam.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        createdById: true,
      },
    });

    if (!team) {
      throw new NotFoundException('Team not found.');
    }

    this.assertCanManageTeam(actor, team.createdById);

    try {
      await this.prisma.donorTeam.update({
        where: { id: teamId },
        data: {
          slug: dto.slug?.trim().toLowerCase(),
          name: dto.name?.trim(),
          type: dto.type,
          division: this.normalizeNullableText(dto.division),
          district: this.normalizeNullableText(dto.district),
          thana: this.normalizeNullableText(dto.thana),
        },
      });

      return this.getById(teamId, actor);
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async remove(teamId: string, actor: AuthUser) {
    const team = await this.prisma.donorTeam.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        createdById: true,
      },
    });

    if (!team) {
      throw new NotFoundException('Team not found.');
    }

    this.assertCanManageTeam(actor, team.createdById);

    const membersDetached = await this.prisma.$transaction(async (tx) => {
      const detached = await tx.user.updateMany({
        where: { teamId },
        data: {
          teamId: null,
        },
      });

      await tx.rewardAccount.updateMany({
        where: { teamId },
        data: {
          teamId: null,
          teamRank: null,
        },
      });

      await tx.teamLeaderboardEntry.deleteMany({
        where: { teamId },
      });

      await tx.donorTeam.delete({
        where: { id: teamId },
      });

      return detached.count;
    });

    return {
      id: teamId,
      deleted: true,
      membersDetached,
    };
  }

  async join(teamId: string, actor: AuthUser) {
    const [team, actorRecord] = await Promise.all([
      this.prisma.donorTeam.findUnique({
        where: { id: teamId },
        select: { id: true },
      }),
      this.assertActorExists(actor.sub),
    ]);

    if (!team) {
      throw new NotFoundException('Team not found.');
    }

    if (actorRecord.teamId === teamId) {
      return {
        status: 'ALREADY_MEMBER',
        team: await this.getById(teamId, actor),
      };
    }

    if (actorRecord.teamId) {
      throw new ConflictException(
        'You are already in another team. Leave current team before joining this team.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: actor.sub },
        data: {
          teamId,
        },
      });

      await tx.rewardAccount.updateMany({
        where: {
          userId: actor.sub,
        },
        data: {
          teamId,
        },
      });
    });

    return {
      status: 'JOINED',
      team: await this.getById(teamId, actor),
    };
  }

  async leave(teamId: string, actor: AuthUser) {
    const actorRecord = await this.assertActorExists(actor.sub);

    if (!actorRecord.teamId) {
      throw new NotFoundException('You are not a member of any team.');
    }

    if (actorRecord.teamId !== teamId) {
      throw new BadRequestException('You are not a member of this team.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: {
          id: actor.sub,
        },
        data: {
          teamId: null,
        },
      });

      await tx.rewardAccount.updateMany({
        where: {
          userId: actor.sub,
        },
        data: {
          teamId: null,
          teamRank: null,
        },
      });
    });

    return {
      teamId,
      left: true,
    };
  }

  async removeMember(teamId: string, memberId: string, actor: AuthUser) {
    const [team, member] = await Promise.all([
      this.prisma.donorTeam.findUnique({
        where: { id: teamId },
        select: {
          id: true,
          createdById: true,
        },
      }),
      this.prisma.user.findUnique({
        where: { id: memberId },
        select: {
          id: true,
          teamId: true,
        },
      }),
    ]);

    if (!team) {
      throw new NotFoundException('Team not found.');
    }

    this.assertCanManageTeam(actor, team.createdById);

    if (!member || member.teamId !== teamId) {
      throw new NotFoundException('Member not found in this team.');
    }

    if (member.id === team.createdById) {
      throw new BadRequestException(
        'Team creator cannot be removed from membership. Use leave instead.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: {
          id: memberId,
        },
        data: {
          teamId: null,
        },
      });

      await tx.rewardAccount.updateMany({
        where: {
          userId: memberId,
        },
        data: {
          teamId: null,
          teamRank: null,
        },
      });
    });

    return {
      teamId,
      memberId,
      removed: true,
    };
  }

  async getLeaderboard(
    scope: TeamLeaderboardScope,
    location: string | undefined,
    page: number,
    limit: number,
  ) {
    const normalizedLocation = location?.trim();
    if (
      (scope === 'division' || scope === 'district') &&
      (!normalizedLocation || normalizedLocation.length === 0)
    ) {
      throw new BadRequestException(
        "location is required when scope is 'division' or 'district'.",
      );
    }

    const skip = (page - 1) * limit;
    const where: Prisma.RewardAccountWhereInput = {
      teamId: {
        not: null,
      },
    };

    if (scope === 'division') {
      where.team = {
        division: normalizedLocation,
      };
    } else if (scope === 'district') {
      where.team = {
        district: normalizedLocation,
      };
    }

    const [grouped, distinctTeamIds] = await Promise.all([
      this.prisma.rewardAccount.groupBy({
        by: ['teamId'],
        where,
        _sum: {
          totalPoints: true,
        },
        orderBy: {
          _sum: {
            totalPoints: 'desc',
          },
        },
        skip,
        take: limit,
      }),
      this.prisma.rewardAccount.findMany({
        where,
        distinct: ['teamId'],
        select: {
          teamId: true,
        },
      }),
    ]);

    const groupedTeamIds = grouped
      .map((row) => row.teamId)
      .filter((teamId): teamId is string => Boolean(teamId));

    const teams =
      groupedTeamIds.length > 0
        ? await this.prisma.donorTeam.findMany({
            where: {
              id: {
                in: groupedTeamIds,
              },
            },
            select: {
              id: true,
              slug: true,
              name: true,
              type: true,
              division: true,
              district: true,
              thana: true,
              createdAt: true,
              updatedAt: true,
              creator: {
                select: userPreviewSelect,
              },
              _count: {
                select: {
                  members: true,
                },
              },
            },
          })
        : [];

    const teamMap = new Map(teams.map((team) => [team.id, team]));

    const data = grouped
      .map((row, index) => {
        if (!row.teamId) {
          return null;
        }

        const team = teamMap.get(row.teamId);
        if (!team) {
          return null;
        }

        return {
          rank: skip + index + 1,
          teamId: row.teamId,
          points: row._sum.totalPoints ?? 0,
          team,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

    const total = distinctTeamIds.filter((row) => Boolean(row.teamId)).length;

    return {
      scope,
      location:
        scope === 'national' ? null : normalizedLocation ?? null,
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  private buildListWhere(
    actorId: string,
    options: ListTeamsOptions,
  ): Prisma.DonorTeamWhereInput {
    const and: Prisma.DonorTeamWhereInput[] = [];

    if (options.mine) {
      and.push({
        members: {
          some: {
            id: actorId,
          },
        },
      });
    }

    if (options.type) {
      and.push({
        type: options.type,
      });
    }

    if (options.division) {
      and.push({
        division: options.division,
      });
    }

    if (options.district) {
      and.push({
        district: options.district,
      });
    }

    if (options.thana) {
      and.push({
        thana: options.thana,
      });
    }

    if (options.q) {
      and.push({
        OR: [
          {
            slug: {
              contains: options.q,
              mode: 'insensitive',
            },
          },
          {
            name: {
              contains: options.q,
              mode: 'insensitive',
            },
          },
        ],
      });
    }

    if (and.length === 0) {
      return {};
    }

    return {
      AND: and,
    };
  }

  private async assertActorExists(actorId: string) {
    const actor = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: {
        id: true,
        teamId: true,
      },
    });

    if (!actor) {
      throw new NotFoundException('User not found.');
    }

    return actor;
  }

  private assertCanManageTeam(actor: AuthUser, teamCreatorId: string): void {
    if (actor.sub === teamCreatorId || this.isAdmin(actor.role)) {
      return;
    }

    throw new ForbiddenException(
      'Only the team creator or platform admin can manage this team.',
    );
  }

  private normalizeNullableText(value: string | undefined): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }

    const normalized = value.trim();
    return normalized.length > 0 ? normalized : null;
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
        throw new ConflictException('A unique field already exists.');
      }
      if (error.code === 'P2025') {
        throw new NotFoundException('Requested record was not found.');
      }
      if (error.code === 'P2003') {
        throw new BadRequestException('Invalid relation reference in request payload.');
      }
    }

    throw error;
  }
}

