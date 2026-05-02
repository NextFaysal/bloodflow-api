import { Injectable } from '@nestjs/common';
import { FriendStatus, PostVisibility, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

type VolunteerFeedOptions = {
  actorId: string;
  page: number;
  limit: number;
  minScore: number;
  taskType?: string;
  minHours?: number;
  sortBy?: 'SCORE' | 'RECENT';
};

const authorPreviewSelect = {
  id: true,
  slug: true,
  blood: true,
  profile: {
    select: {
      name: true,
      profileImage: true,
      division: true,
      district: true,
      badgeLevel: true,
      volunteerScore: true,
      volunteerStreak: true,
    },
  },
} satisfies Prisma.UserSelect;

@Injectable()
export class VolunteerFeedService {
  constructor(private readonly prisma: PrismaService) {}

  async listVolunteerFeed(options: VolunteerFeedOptions) {
    const safeMinScore = this.clamp(options.minScore, 0, 1);
    const safeMinHours =
      typeof options.minHours === 'number' && Number.isFinite(options.minHours)
        ? this.clamp(options.minHours, 0, 24)
        : null;
    const normalizedTaskType = options.taskType?.trim().toUpperCase() || null;
    const sortBy = options.sortBy === 'RECENT' ? 'RECENT' : 'SCORE';
    const skip = (options.page - 1) * options.limit;
    const scope = this.buildReadablePostScope(options.actorId);
    const andConditions: Prisma.PostWhereInput[] = [
      scope,
      {
        author: {
          profile: {
            volunteerScore: {
              gt: safeMinScore,
            },
          },
        },
      },
    ];

    if (normalizedTaskType || safeMinHours !== null) {
      andConditions.push({
        metadata: {
          path: ['category'],
          equals: 'VOLUNTEER_ACTIVITY',
        },
      });
    }

    if (normalizedTaskType) {
      andConditions.push({
        metadata: {
          path: ['taskType'],
          equals: normalizedTaskType,
        },
      });
    }

    if (safeMinHours !== null) {
      andConditions.push({
        metadata: {
          path: ['hoursSpent'],
          gte: safeMinHours,
        },
      });
    }

    const where: Prisma.PostWhereInput = {
      isArchived: false,
      AND: andConditions,
    };

    const orderBy: Prisma.PostOrderByWithRelationInput[] =
      sortBy === 'RECENT'
        ? [{ createdAt: 'desc' }]
        : [
            {
              author: {
                profile: {
                  volunteerScore: 'desc',
                },
              },
            },
            {
              createdAt: 'desc',
            },
          ];

    const [data, total] = await Promise.all([
      this.prisma.post.findMany({
        where,
        skip,
        take: options.limit,
        orderBy,
        include: {
          author: {
            select: authorPreviewSelect,
          },
          group: {
            select: {
              id: true,
              slug: true,
              name: true,
            },
          },
          _count: {
            select: {
              comments: true,
              reactions: true,
            },
          },
          reactions: {
            where: {
              userId: options.actorId,
            },
            select: {
              type: true,
            },
            take: 1,
          },
        },
      }),
      this.prisma.post.count({ where }),
    ]);

    const normalizedData = data.map((post) => ({
      ...post,
      viewerReaction: post.reactions[0]?.type ?? null,
    }));

    return {
      data: normalizedData,
      meta: {
        total,
        page: options.page,
        limit: options.limit,
        totalPages: Math.ceil(total / options.limit),
      },
    };
  }

  private buildReadablePostScope(actorId: string): Prisma.PostWhereInput {
    return {
      OR: [
        {
          authorId: actorId,
        },
        {
          visibility: PostVisibility.PUBLIC,
          groupId: null,
        },
        {
          AND: [
            {
              visibility: PostVisibility.FRIENDS,
              groupId: null,
            },
            {
              OR: [
                {
                  author: {
                    friendRequestsSent: {
                      some: {
                        addresseeId: actorId,
                        status: FriendStatus.ACCEPTED,
                      },
                    },
                  },
                },
                {
                  author: {
                    friendRequestsReceived: {
                      some: {
                        requesterId: actorId,
                        status: FriendStatus.ACCEPTED,
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
        {
          visibility: PostVisibility.GROUP,
          group: {
            members: {
              some: {
                userId: actorId,
              },
            },
          },
        },
      ],
    };
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
  }
}
