import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  GroupJoinPolicy,
  GroupJoinRequestStatus,
  GroupMemberRole,
  GroupVisibility,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateGroupDto } from './dto/create-group.dto';
import { GroupJoinReviewAction } from './dto/review-group-join-request.dto';
import { UpdateGroupDto } from './dto/update-group.dto';

type ListGroupsOptions = {
  mine: boolean;
  visibility?: GroupVisibility;
  q?: string;
  page: number;
  limit: number;
};

const userPreviewSelect = {
  id: true,
  slug: true,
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

@Injectable()
export class GroupService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actorId: string, dto: CreateGroupDto) {
    const slug = dto.slug.trim().toLowerCase();
    const name = dto.name.trim();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const group = await tx.communityGroup.create({
          data: {
            slug,
            name,
            description: dto.description?.trim(),
            imageUrl: dto.imageUrl?.trim(),
            visibility: dto.visibility ?? GroupVisibility.PUBLIC,
            joinPolicy: dto.joinPolicy ?? GroupJoinPolicy.OPEN,
            createdById: actorId,
          },
        });

        await tx.communityGroupMember.create({
          data: {
            groupId: group.id,
            userId: actorId,
            role: GroupMemberRole.OWNER,
          },
        });

        return group;
      });

      return this.getById(created.id, actorId);
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(actorId: string, options: ListGroupsOptions) {
    const skip = (options.page - 1) * options.limit;
    const where = this.buildListWhere(actorId, options);

    const [data, total] = await Promise.all([
      this.prisma.communityGroup.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ updatedAt: 'desc' }],
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
          imageUrl: true,
          visibility: true,
          joinPolicy: true,
          isActive: true,
          createdById: true,
          createdAt: true,
          updatedAt: true,
          creator: {
            select: userPreviewSelect,
          },
          _count: {
            select: {
              members: true,
              joinRequests: true,
            },
          },
          members: {
            where: { userId: actorId },
            select: {
              role: true,
              joinedAt: true,
            },
            take: 1,
          },
          joinRequests: {
            where: { userId: actorId },
            select: {
              id: true,
              status: true,
              requestedAt: true,
              resolvedAt: true,
            },
            orderBy: { requestedAt: 'desc' },
            take: 1,
          },
        },
      }),
      this.prisma.communityGroup.count({ where }),
    ]);

    return {
      data: data.map((group) => ({
        ...group,
        currentUserMembership: group.members[0] ?? null,
        currentUserJoinRequest: group.joinRequests[0] ?? null,
      })),
      meta: {
        total,
        page: options.page,
        limit: options.limit,
        totalPages: Math.ceil(total / options.limit),
      },
    };
  }

  async getById(groupId: string, actorId: string) {
    const group = await this.prisma.communityGroup.findUnique({
      where: { id: groupId },
      include: {
        creator: {
          select: userPreviewSelect,
        },
        members: {
          take: 50,
          orderBy: [{ joinedAt: 'asc' }],
          select: {
            id: true,
            role: true,
            joinedAt: true,
            user: {
              select: userPreviewSelect,
            },
          },
        },
        _count: {
          select: {
            members: true,
            joinRequests: true,
          },
        },
      },
    });

    if (!group) {
      throw new NotFoundException('Group not found.');
    }

    const membership = await this.prisma.communityGroupMember.findUnique({
      where: {
        groupId_userId: {
          groupId,
          userId: actorId,
        },
      },
      select: {
        id: true,
        role: true,
        joinedAt: true,
      },
    });

    if ((group.visibility === GroupVisibility.PRIVATE || !group.isActive) && !membership) {
      throw new ForbiddenException('You do not have access to this private group.');
    }

    const joinRequest = await this.prisma.communityGroupJoinRequest.findUnique({
      where: {
        groupId_userId: {
          groupId,
          userId: actorId,
        },
      },
      select: {
        id: true,
        status: true,
        requestedAt: true,
        resolvedAt: true,
      },
    });

    return {
      ...group,
      currentUserMembership: membership,
      currentUserJoinRequest: joinRequest,
    };
  }

  async update(groupId: string, actorId: string, dto: UpdateGroupDto) {
    const membership = await this.assertGroupRole(
      groupId,
      actorId,
      [GroupMemberRole.OWNER, GroupMemberRole.ADMIN],
      'You can manage this group only if you are owner/admin.',
    );

    if (dto.isActive !== undefined && membership.role !== GroupMemberRole.OWNER) {
      throw new ForbiddenException('Only group owner can change group active status.');
    }

    try {
      const updated = await this.prisma.communityGroup.update({
        where: { id: groupId },
        data: {
          slug: dto.slug?.trim().toLowerCase(),
          name: dto.name?.trim(),
          description: dto.description?.trim(),
          imageUrl: dto.imageUrl?.trim(),
          visibility: dto.visibility,
          joinPolicy: dto.joinPolicy,
          isActive: dto.isActive,
        },
      });

      return this.getById(updated.id, actorId);
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async remove(groupId: string, actorId: string) {
    await this.assertGroupRole(
      groupId,
      actorId,
      [GroupMemberRole.OWNER],
      'Only group owner can delete the group.',
    );

    await this.prisma.communityGroup.delete({
      where: { id: groupId },
    });

    return { id: groupId, deleted: true };
  }

  async join(groupId: string, actorId: string, note?: string) {
    const group = await this.prisma.communityGroup.findUnique({
      where: { id: groupId },
      select: {
        id: true,
        joinPolicy: true,
        isActive: true,
      },
    });

    if (!group) {
      throw new NotFoundException('Group not found.');
    }

    if (!group.isActive) {
      throw new BadRequestException('This group is inactive right now.');
    }

    const existingMember = await this.prisma.communityGroupMember.findUnique({
      where: {
        groupId_userId: {
          groupId,
          userId: actorId,
        },
      },
      select: {
        id: true,
        role: true,
        joinedAt: true,
      },
    });

    if (existingMember) {
      return {
        status: 'ALREADY_MEMBER',
        membership: existingMember,
      };
    }

    if (group.joinPolicy === GroupJoinPolicy.OPEN) {
      const membership = await this.prisma.$transaction(async (tx) => {
        const createdMember = await tx.communityGroupMember.create({
          data: {
            groupId,
            userId: actorId,
            role: GroupMemberRole.MEMBER,
          },
          select: {
            id: true,
            role: true,
            joinedAt: true,
          },
        });

        await tx.communityGroupJoinRequest.upsert({
          where: {
            groupId_userId: {
              groupId,
              userId: actorId,
            },
          },
          create: {
            groupId,
            userId: actorId,
            status: GroupJoinRequestStatus.APPROVED,
            note: note?.trim(),
            resolvedAt: new Date(),
          },
          update: {
            status: GroupJoinRequestStatus.APPROVED,
            note: note?.trim(),
            resolvedAt: new Date(),
            resolvedById: null,
          },
        });

        return createdMember;
      });

      return {
        status: 'JOINED',
        membership,
      };
    }

    const request = await this.prisma.communityGroupJoinRequest.upsert({
      where: {
        groupId_userId: {
          groupId,
          userId: actorId,
        },
      },
      create: {
        groupId,
        userId: actorId,
        status: GroupJoinRequestStatus.PENDING,
        note: note?.trim(),
      },
      update: {
        status: GroupJoinRequestStatus.PENDING,
        note: note?.trim(),
        requestedAt: new Date(),
        resolvedAt: null,
        resolvedById: null,
      },
      select: {
        id: true,
        status: true,
        note: true,
        requestedAt: true,
      },
    });

    return {
      status: 'REQUESTED',
      request,
    };
  }

  async leave(groupId: string, actorId: string) {
    const membership = await this.prisma.communityGroupMember.findUnique({
      where: {
        groupId_userId: {
          groupId,
          userId: actorId,
        },
      },
      select: {
        id: true,
        role: true,
      },
    });

    if (!membership) {
      throw new NotFoundException('You are not a member of this group.');
    }

    if (membership.role === GroupMemberRole.OWNER) {
      const ownerCount = await this.prisma.communityGroupMember.count({
        where: {
          groupId,
          role: GroupMemberRole.OWNER,
        },
      });

      if (ownerCount <= 1) {
        throw new BadRequestException(
          'You are the only owner. Transfer ownership before leaving the group.',
        );
      }
    }

    await this.prisma.communityGroupMember.delete({
      where: {
        groupId_userId: {
          groupId,
          userId: actorId,
        },
      },
    });

    return { groupId, left: true };
  }

  async cancelMyJoinRequest(groupId: string, actorId: string) {
    const request = await this.prisma.communityGroupJoinRequest.findUnique({
      where: {
        groupId_userId: {
          groupId,
          userId: actorId,
        },
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!request) {
      throw new NotFoundException('Join request not found.');
    }

    if (request.status !== GroupJoinRequestStatus.PENDING) {
      throw new BadRequestException('Only pending requests can be cancelled.');
    }

    return this.prisma.communityGroupJoinRequest.update({
      where: { id: request.id },
      data: {
        status: GroupJoinRequestStatus.CANCELLED,
        resolvedAt: new Date(),
        resolvedById: actorId,
      },
      select: {
        id: true,
        status: true,
        requestedAt: true,
        resolvedAt: true,
      },
    });
  }

  async listPendingRequests(groupId: string, actorId: string, page = 1, limit = 20) {
    await this.assertGroupRole(
      groupId,
      actorId,
      [GroupMemberRole.OWNER, GroupMemberRole.ADMIN, GroupMemberRole.MODERATOR],
      'You can review requests only as owner/admin/moderator.',
    );

    const skip = (page - 1) * limit;
    const where: Prisma.CommunityGroupJoinRequestWhereInput = {
      groupId,
      status: GroupJoinRequestStatus.PENDING,
    };

    const [data, total] = await Promise.all([
      this.prisma.communityGroupJoinRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ requestedAt: 'asc' }],
        select: {
          id: true,
          status: true,
          note: true,
          requestedAt: true,
          user: {
            select: userPreviewSelect,
          },
        },
      }),
      this.prisma.communityGroupJoinRequest.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async reviewJoinRequest(
    groupId: string,
    requestId: string,
    actorId: string,
    action: GroupJoinReviewAction,
  ) {
    await this.assertGroupRole(
      groupId,
      actorId,
      [GroupMemberRole.OWNER, GroupMemberRole.ADMIN, GroupMemberRole.MODERATOR],
      'You can review requests only as owner/admin/moderator.',
    );

    const request = await this.prisma.communityGroupJoinRequest.findFirst({
      where: {
        id: requestId,
        groupId,
      },
      select: {
        id: true,
        groupId: true,
        userId: true,
        status: true,
      },
    });

    if (!request) {
      throw new NotFoundException('Join request not found for this group.');
    }

    if (request.status !== GroupJoinRequestStatus.PENDING) {
      throw new BadRequestException('Only pending requests can be reviewed.');
    }

    if (action === GroupJoinReviewAction.APPROVE) {
      const approved = await this.prisma.$transaction(async (tx) => {
        await tx.communityGroupMember.upsert({
          where: {
            groupId_userId: {
              groupId,
              userId: request.userId,
            },
          },
          create: {
            groupId,
            userId: request.userId,
            role: GroupMemberRole.MEMBER,
          },
          update: {},
        });

        return tx.communityGroupJoinRequest.update({
          where: { id: request.id },
          data: {
            status: GroupJoinRequestStatus.APPROVED,
            resolvedAt: new Date(),
            resolvedById: actorId,
          },
          select: {
            id: true,
            status: true,
            resolvedAt: true,
            resolvedById: true,
          },
        });
      });

      return {
        request: approved,
        action: GroupJoinReviewAction.APPROVE,
      };
    }

    const rejected = await this.prisma.communityGroupJoinRequest.update({
      where: { id: request.id },
      data: {
        status: GroupJoinRequestStatus.REJECTED,
        resolvedAt: new Date(),
        resolvedById: actorId,
      },
      select: {
        id: true,
        status: true,
        resolvedAt: true,
        resolvedById: true,
      },
    });

    return {
      request: rejected,
      action: GroupJoinReviewAction.REJECT,
    };
  }

  private buildListWhere(
    actorId: string,
    options: ListGroupsOptions,
  ): Prisma.CommunityGroupWhereInput {
    const and: Prisma.CommunityGroupWhereInput[] = [
      { isActive: true },
    ];

    if (options.mine) {
      and.push({
        members: {
          some: {
            userId: actorId,
          },
        },
      });
    } else if (options.visibility === GroupVisibility.PRIVATE) {
      and.push({
        visibility: GroupVisibility.PRIVATE,
        members: {
          some: {
            userId: actorId,
          },
        },
      });
    } else {
      and.push({
        OR: [
          { visibility: GroupVisibility.PUBLIC },
          {
            members: {
              some: {
                userId: actorId,
              },
            },
          },
        ],
      });

      if (options.visibility === GroupVisibility.PUBLIC) {
        and.push({
          visibility: GroupVisibility.PUBLIC,
        });
      }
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
          {
            description: {
              contains: options.q,
              mode: 'insensitive',
            },
          },
        ],
      });
    }

    return { AND: and };
  }

  private async assertGroupRole(
    groupId: string,
    actorId: string,
    allowedRoles: GroupMemberRole[],
    errorMessage: string,
  ) {
    const [group, membership] = await Promise.all([
      this.prisma.communityGroup.findUnique({
        where: { id: groupId },
        select: {
          id: true,
        },
      }),
      this.prisma.communityGroupMember.findUnique({
        where: {
          groupId_userId: {
            groupId,
            userId: actorId,
          },
        },
        select: {
          id: true,
          role: true,
        },
      }),
    ]);

    if (!group) {
      throw new NotFoundException('Group not found.');
    }

    if (!membership || !allowedRoles.includes(membership.role)) {
      throw new ForbiddenException(errorMessage);
    }

    return membership;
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
