import { Injectable, NotFoundException } from '@nestjs/common';
import {
  BloodRequestStatus,
  FriendStatus,
  PostVisibility,
  Prisma,
  UrgencyLevel,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

type FeedOptions = {
  page: number;
  limit: number;
};

type NearbyFeedOptions = FeedOptions & {
  radiusKm: number;
};

type ActorContext = {
  id: string;
  blood: string;
  profile: {
    district: string;
    division: string;
  } | null;
  location: {
    latitude: number;
    longitude: number;
  } | null;
};

type FeedItem = {
  type: 'BLOOD_REQUEST' | 'POST';
  id: string;
  finalScore: number;
  distanceKm: number | null;
  authorBoost: number;
  signals: {
    geoScore: number;
    explicitScore: number;
    collabScore: number;
    recencyDecay: number;
    criticalBoost: number;
    rareBoost: number;
    rawScore: number;
  };
  content: unknown;
};

@Injectable()
export class FeedRecommendationService {
  constructor(private readonly prisma: PrismaService) {}

  async getPersonalizedFeed(actorId: string, options: FeedOptions) {
    const actor = await this.loadActorContext(actorId);
    const now = new Date();
    const readableScope = this.buildReadablePostScope(actorId);

    const [requests, posts, interactions] = await Promise.all([
      this.prisma.bloodRequest.findMany({
        where: {
          status: {
            in: [BloodRequestStatus.ACTIVE, BloodRequestStatus.PENDING],
          },
          NOT: [
            {
              status: BloodRequestStatus.PENDING,
              hospitalId: null,
            },
          ],
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 200,
        include: {
          creator: {
            select: {
              id: true,
              slug: true,
              profile: {
                select: {
                  name: true,
                  volunteerScore: true,
                  badgeLevel: true,
                },
              },
            },
          },
          hospital: {
            select: {
              id: true,
              district: true,
            },
          },
          _count: {
            select: {
              donors: true,
            },
          },
        },
      }),
      this.prisma.post.findMany({
        where: {
          isArchived: false,
          AND: [readableScope],
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 200,
        include: {
          author: {
            select: {
              id: true,
              slug: true,
              location: {
                select: {
                  latitude: true,
                  longitude: true,
                },
              },
              profile: {
                select: {
                  name: true,
                  district: true,
                  volunteerScore: true,
                  badgeLevel: true,
                },
              },
            },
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
              userId: actorId,
            },
            select: {
              type: true,
            },
            take: 1,
          },
        },
      }),
      this.prisma.interactionLog.findMany({
        where: {
          userId: actorId,
        },
        include: {
          post: {
            select: {
              authorId: true,
            },
          },
          bloodRequest: {
            select: {
              creatorId: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 500,
      }),
    ]);

    const affinityByAuthor = this.buildAuthorAffinity(interactions);
    const scored: FeedItem[] = [];

    for (const request of requests) {
      const distanceKm = actor.location
        ? this.haversineKm(
            actor.location.latitude,
            actor.location.longitude,
            request.latitude,
            request.longitude,
          )
        : null;

      const geoScore = distanceKm !== null ? 1 / (1 + distanceKm) : 0.2;
      const bloodMatchScore = actor.blood === request.blood ? 1 : 0.15;
      const districtMatchScore =
        actor.profile?.district && request.hospital?.district
          ? actor.profile.district === request.hospital.district
            ? 1
            : 0
          : 0;
      const urgencyNormalized =
        request.urgencyLevel === UrgencyLevel.CRITICAL
          ? 1
          : request.urgencyLevel === UrgencyLevel.URGENT
            ? 0.7
            : 0.4;

      const explicitScore = this.clamp(
        0.6 * bloodMatchScore + 0.2 * districtMatchScore + 0.2 * urgencyNormalized,
        0,
        1,
      );
      const collabScore = this.clamp(
        (affinityByAuthor.get(request.creatorId) ?? 0) / 20,
        0,
        1,
      );
      const rawScore = 0.5 * geoScore + 0.3 * explicitScore + 0.2 * collabScore;
      const recencyDecay = this.recencyDecayFactor(request.createdAt, now);
      const criticalBoost =
        request.urgencyLevel === UrgencyLevel.CRITICAL
          ? 1.4
          : request.urgencyLevel === UrgencyLevel.URGENT
            ? 1.2
            : 1;
      const rareBoost = request.isRareGroup ? 1.15 : 1;
      const authorVolunteerScore = request.creator.profile?.volunteerScore ?? 0;
      const authorBoost = this.computeAuthorBoost(authorVolunteerScore);

      const finalScore = rawScore * recencyDecay * criticalBoost * rareBoost * authorBoost;

      scored.push({
        type: 'BLOOD_REQUEST',
        id: request.id,
        finalScore,
        distanceKm,
        authorBoost,
        signals: {
          geoScore,
          explicitScore,
          collabScore,
          recencyDecay,
          criticalBoost,
          rareBoost,
          rawScore,
        },
        content: request,
      });
    }

    for (const post of posts) {
      const viewerReaction = post.reactions[0]?.type ?? null;
      const distanceKm =
        actor.location && post.author.location
          ? this.haversineKm(
              actor.location.latitude,
              actor.location.longitude,
              post.author.location.latitude,
              post.author.location.longitude,
            )
          : null;

      const geoScore = distanceKm !== null ? 1 / (1 + distanceKm) : 0.2;
      const explicitScore = actor.profile?.district
        ? actor.profile.district === post.author.profile?.district
          ? 1
          : 0.3
        : 0.4;
      const collabScore = this.clamp(
        (affinityByAuthor.get(post.authorId) ?? 0) / 20,
        0,
        1,
      );
      const rawScore = 0.5 * geoScore + 0.3 * explicitScore + 0.2 * collabScore;
      const recencyDecay = this.recencyDecayFactor(post.createdAt, now);
      const authorVolunteerScore = post.author.profile?.volunteerScore ?? 0;
      const authorBoost = this.computeAuthorBoost(authorVolunteerScore);
      const postSignalBoost = this.computePostSignalBoost(
        post.metadata,
        post.mediaUrls.length,
      );

      const finalScore = rawScore * recencyDecay * authorBoost * postSignalBoost;
      scored.push({
        type: 'POST',
        id: post.id,
        finalScore,
        distanceKm,
        authorBoost,
        signals: {
          geoScore,
          explicitScore,
          collabScore,
          recencyDecay,
          criticalBoost: 1,
          rareBoost: 1,
          rawScore,
        },
        content: {
          ...post,
          viewerReaction,
        },
      });
    }

    scored.sort((a, b) => b.finalScore - a.finalScore);

    const total = scored.length;
    const start = (options.page - 1) * options.limit;
    const data = scored.slice(start, start + options.limit);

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

  async getNearbyFeed(actorId: string, options: NearbyFeedOptions) {
    const actor = await this.loadActorContext(actorId);
    if (!actor.location) {
      return {
        data: [],
        meta: {
          total: 0,
          page: options.page,
          limit: options.limit,
          totalPages: 0,
        },
        warning: 'User location is required for nearby feed.',
      };
    }

    const readableScope = this.buildReadablePostScope(actorId);
    const [requests, posts] = await Promise.all([
      this.prisma.bloodRequest.findMany({
        where: {
          status: {
            in: [BloodRequestStatus.ACTIVE, BloodRequestStatus.PENDING],
          },
          NOT: [
            {
              status: BloodRequestStatus.PENDING,
              hospitalId: null,
            },
          ],
        },
        orderBy: [{ createdAt: 'desc' }],
        include: {
          creator: {
            select: {
              id: true,
              slug: true,
              profile: {
                select: {
                  name: true,
                  badgeLevel: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.post.findMany({
        where: {
          isArchived: false,
          author: {
            location: {
              isNot: null,
            },
          },
          AND: [readableScope],
        },
        orderBy: [{ createdAt: 'desc' }],
        include: {
          author: {
            select: {
              id: true,
              slug: true,
              location: {
                select: {
                  latitude: true,
                  longitude: true,
                },
              },
              profile: {
                select: {
                  name: true,
                  badgeLevel: true,
                },
              },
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
              userId: actorId,
            },
            select: {
              type: true,
            },
            take: 1,
          },
        },
      }),
    ]);

    const actorLat = actor.location.latitude;
    const actorLng = actor.location.longitude;
    const nearby: Array<{
      type: 'BLOOD_REQUEST' | 'POST';
      id: string;
      distanceKm: number;
      createdAt: Date;
      content: unknown;
    }> = [];

    for (const request of requests) {
      const distanceKm = this.haversineKm(
        actorLat,
        actorLng,
        request.latitude,
        request.longitude,
      );
      if (distanceKm <= options.radiusKm) {
        nearby.push({
          type: 'BLOOD_REQUEST',
          id: request.id,
          distanceKm,
          createdAt: request.createdAt,
          content: request,
        });
      }
    }

    for (const post of posts) {
      if (!post.author.location) {
        continue;
      }
      const viewerReaction = post.reactions[0]?.type ?? null;
      const distanceKm = this.haversineKm(
        actorLat,
        actorLng,
        post.author.location.latitude,
        post.author.location.longitude,
      );
      if (distanceKm <= options.radiusKm) {
        nearby.push({
          type: 'POST',
          id: post.id,
          distanceKm,
          createdAt: post.createdAt,
          content: {
            ...post,
            viewerReaction,
          },
        });
      }
    }

    nearby.sort((a, b) => {
      const distanceOrder = a.distanceKm - b.distanceKm;
      if (distanceOrder !== 0) {
        return distanceOrder;
      }
      return b.createdAt.getTime() - a.createdAt.getTime();
    });

    const total = nearby.length;
    const start = (options.page - 1) * options.limit;
    const paged = nearby.slice(start, start + options.limit);

    return {
      data: paged,
      meta: {
        total,
        page: options.page,
        limit: options.limit,
        totalPages: Math.ceil(total / options.limit),
      },
    };
  }

  private async loadActorContext(actorId: string): Promise<ActorContext> {
    const actor = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: {
        id: true,
        blood: true,
        profile: {
          select: {
            district: true,
            division: true,
          },
        },
        location: {
          select: {
            latitude: true,
            longitude: true,
          },
        },
      },
    });

    if (!actor) {
      throw new NotFoundException('User not found.');
    }

    return actor;
  }

  private buildAuthorAffinity(
    interactions: Array<{
      score: number;
      post: { authorId: string } | null;
      bloodRequest: { creatorId: string } | null;
    }>,
  ): Map<string, number> {
    const affinity = new Map<string, number>();

    for (const interaction of interactions) {
      const authorId = interaction.post?.authorId ?? interaction.bloodRequest?.creatorId;
      if (!authorId) {
        continue;
      }

      const weightedScore = Math.max(interaction.score, 1);
      const existing = affinity.get(authorId) ?? 0;
      affinity.set(authorId, existing + weightedScore);
    }

    return affinity;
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

  private recencyDecayFactor(createdAt: Date, now: Date): number {
    const hoursSince = Math.max(
      0,
      (now.getTime() - createdAt.getTime()) / (1000 * 60 * 60),
    );
    return Math.exp(-hoursSince / 48);
  }

  private computeAuthorBoost(score: number): number {
    const normalized = this.clamp(score, 0, 1);
    return Math.min(1.3, 1 + 0.3 * normalized);
  }

  private computePostSignalBoost(metadata: unknown, mediaCount: number): number {
    const metadataObject =
      metadata && typeof metadata === 'object' && !Array.isArray(metadata)
        ? (metadata as Record<string, unknown>)
        : null;

    const categoryRaw = metadataObject?.category;
    const category =
      typeof categoryRaw === 'string' ? categoryRaw.trim().toUpperCase() : '';

    const categoryBoost =
      category === 'DONATION' ? 1.15 : category === 'VOLUNTEER_ACTIVITY' ? 1.1 : 1;
    const mediaBoost = mediaCount > 0 ? 1.05 : 1;

    const taskTypeRaw = metadataObject?.taskType;
    const taskType = typeof taskTypeRaw === 'string' ? taskTypeRaw.trim().toUpperCase() : '';
    const taskTypeBoost =
      taskType === 'BLOOD_DRIVE' || taskType === 'FIELD_SUPPORT'
        ? 1.05
        : taskType === 'AWARENESS' || taskType === 'LOGISTICS'
          ? 1.03
          : 1;

    const hoursRaw = metadataObject?.hoursSpent;
    const hours =
      typeof hoursRaw === 'number'
        ? hoursRaw
        : typeof hoursRaw === 'string'
          ? Number.parseFloat(hoursRaw)
          : Number.NaN;
    const hoursBoost = Number.isFinite(hours)
      ? 1 + this.clamp(hours, 0, 8) * 0.01
      : 1;

    return categoryBoost * mediaBoost * taskTypeBoost * hoursBoost;
  }

  private haversineKm(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const toRad = (value: number) => (value * Math.PI) / 180;
    const earthRadiusKm = 6371;

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) *
        Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return earthRadiusKm * c;
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
  }
}
