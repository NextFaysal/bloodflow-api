import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BloodGroup,
  FriendStatus,
  InteractionType,
  PostVisibility,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { UpdateLocationDto } from './dto/update-location.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

type WorkHistoryEntryType =
  | 'DONATION'
  | 'REFERRAL_JOIN'
  | 'REFERRAL_DONATION'
  | 'SOCIAL_REACTION'
  | 'SOCIAL_COMMENT'
  | 'SOCIAL_SHARE'
  | 'VOLUNTEER_DAY';

type WorkHistoryEntry = {
  id: string;
  type: WorkHistoryEntryType;
  createdAt: Date;
  title: string;
  description: string;
  points: number | null;
  metadata: Record<string, unknown> | null;
};

type LastDonationFilter =
  | 'ALL'
  | 'NEVER'
  | 'WITHIN_3M'
  | 'WITHIN_6M'
  | 'WITHIN_12M'
  | 'OVER_12M';

type DonationEligibilityFilter = 'ALL' | 'ELIGIBLE_NOW' | 'COOLDOWN';
type AccountStatusFilter = 'ALL' | 'ACTIVE' | 'DEACTIVATED' | 'BANNED';

@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtimeService: RealtimeService,
  ) {}

  async findMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        slug: true,
        email: true,
        number: true,
        role: true,
        blood: true,
        isActive: true,
        isBanned: true,
        referralCode: true,
        qrCode: true,
        lastDonateDate: true,
        createdAt: true,
        profile: true,
        location: true,
        rewardAccount: {
          include: {
            transactions: {
              orderBy: { createdAt: 'desc' },
              take: 10,
            },
          },
        },
        foundationMemberships: {
          include: {
            foundation: {
              select: {
                id: true,
                slug: true,
                name: true,
                logo: true,
                division: true,
                isVerified: true,
              },
            },
          },
        },
        _count: {
          select: {
            requestsCreated: true,
            foundationMemberships: true,
            branchMemberships: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
    });

    if (!profile) {
      throw new NotFoundException('User profile not found.');
    }

    const nextHasDonatedBefore = dto.hasDonatedBefore ?? profile.hasDonatedBefore;
    let nextLastDonationDate =
      dto.lastDonationDate !== undefined
        ? new Date(dto.lastDonationDate)
        : profile.lastDonationDate;

    if (!nextHasDonatedBefore) {
      nextLastDonationDate = null;
    }

    if (nextHasDonatedBefore && !nextLastDonationDate) {
      throw new BadRequestException(
        'Last donation date is required when donated-before is true.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updatedProfile = await tx.userProfile.update({
        where: { userId },
        data: {
          name: dto.name,
          gender: dto.gender,
          dob: dto.dob ? new Date(dto.dob) : undefined,
          profileImage: dto.profileImage,
          coverImage: dto.coverImage,
          division: dto.division,
          district: dto.district,
          thana: dto.thana,
          address: dto.address,
          about: dto.about,
          isAvailable: dto.isAvailable,
          isPublicProfile: dto.isPublicProfile,
          showPhoneNumber: dto.showPhoneNumber,
          allowDirectMessages: dto.allowDirectMessages,
          allowFriendRequests: dto.allowFriendRequests,
          hasDonatedBefore: nextHasDonatedBefore,
          lastDonationDate: nextLastDonationDate,
          guardianWatch: dto.guardianWatch,
          socialLinks: dto.socialLinks as Prisma.InputJsonValue,
        },
      });

      await tx.user.update({
        where: { id: userId },
        data: {
          lastDonateDate: nextLastDonationDate,
        },
      });

      return updatedProfile;
    });
  }

  async updateLocation(userId: string, dto: UpdateLocationDto) {
    const normalizedRequestId = this.normalizeOptionalRequestId(dto.requestId);

    if (typeof normalizedRequestId === 'string') {
      await this.assertRequestTrackingAccess(userId, normalizedRequestId);
    }

    const previousLocation = await this.prisma.userLocation.findUnique({
      where: { userId },
      select: {
        requestId: true,
      },
    });

    const location = await this.prisma.userLocation.upsert({
      where: { userId },
      create: {
        userId,
        latitude: dto.latitude,
        longitude: dto.longitude,
        accuracy: dto.accuracy,
        isTracking: dto.isTracking ?? false,
        requestId: normalizedRequestId,
      },
      update: {
        latitude: dto.latitude,
        longitude: dto.longitude,
        accuracy: dto.accuracy,
        isTracking: dto.isTracking,
        requestId: normalizedRequestId,
      },
    });

    const requestIds = new Set<string>();
    if (previousLocation?.requestId) {
      requestIds.add(previousLocation.requestId);
    }
    if (location.requestId) {
      requestIds.add(location.requestId);
    }

    for (const requestId of requestIds) {
      this.realtimeService.emitToRequest(requestId, 'request.location.updated', {
        requestId,
        userId: location.userId,
        latitude: location.latitude,
        longitude: location.longitude,
        accuracy: location.accuracy,
        isTracking: location.isTracking && location.requestId === requestId,
        updatedAt: location.updatedAt,
      });
    }

    return location;
  }

  async findPublicProfile(slug: string) {
    const user = await this.prisma.user.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        isActive: true,
        isBanned: true,
        number: true,
        blood: true,
        role: true,
        lastDonateDate: true,
        qrCode: true,
        createdAt: true,
        profile: {
          select: {
            name: true,
            gender: true,
            profileImage: true,
            coverImage: true,
            division: true,
            district: true,
            totalDonated: true,
            about: true,
            isAvailable: true,
            isPublicProfile: true,
            showPhoneNumber: true,
            allowDirectMessages: true,
            allowFriendRequests: true,
            hasDonatedBefore: true,
            lastDonationDate: true,
            badgeLevel: true,
            financialBadge: true,
            isRareGroup: true,
            socialLinks: true,
          },
        },
        rewardAccount: {
          select: {
            totalPoints: true,
            badgeLevel: true,
          },
        },
        foundationMemberships: {
          select: {
            role: true,
            joinedAt: true,
            foundation: {
              select: {
                id: true,
                slug: true,
                name: true,
                logo: true,
                division: true,
                isVerified: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    this.assertProfileVisibility(user.isActive, user.isBanned);

    return {
      id: user.id,
      slug: user.slug,
      blood: user.blood,
      role: user.role,
      lastDonateDate: user.lastDonateDate,
      qrCode: user.qrCode,
      createdAt: user.createdAt,
      profile: user.profile,
      rewardAccount: user.rewardAccount,
      organizations: user.foundationMemberships.map((membership) => ({
        role: membership.role,
        joinedAt: membership.joinedAt,
        foundation: membership.foundation,
      })),
      contact: {
        phoneNumber: user.profile?.showPhoneNumber ? user.number : null,
        allowDirectMessages: user.profile?.allowDirectMessages ?? true,
        allowFriendRequests: user.profile?.allowFriendRequests ?? true,
      },
    };
  }

  async getProfileActivity(slug: string, actorId: string, limit = 10) {
    const safeLimit = this.clamp(limit, 1, 50);

    const user = await this.prisma.user.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        isActive: true,
        isBanned: true,
        number: true,
        blood: true,
        role: true,
        createdAt: true,
        lastDonateDate: true,
        referralCode: true,
        profile: {
          select: {
            name: true,
            profileImage: true,
            coverImage: true,
            gender: true,
            dob: true,
            division: true,
            district: true,
            thana: true,
            address: true,
            about: true,
            totalDonated: true,
            isAvailable: true,
            isPublicProfile: true,
            showPhoneNumber: true,
            allowDirectMessages: true,
            allowFriendRequests: true,
            hasDonatedBefore: true,
            lastDonationDate: true,
            badgeLevel: true,
            financialBadge: true,
            isRareGroup: true,
            volunteerStreak: true,
            longestStreak: true,
            lastActiveDate: true,
            volunteerScore: true,
            weeklyActionPoints: true,
            socialLinks: true,
          },
        },
        rewardAccount: {
          select: {
            totalPoints: true,
            badgeLevel: true,
          },
        },
        foundationMemberships: {
          select: {
            role: true,
            joinedAt: true,
            foundation: {
              select: {
                id: true,
                slug: true,
                name: true,
                logo: true,
                division: true,
                isVerified: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    this.assertProfileVisibility(user.isActive, user.isBanned);

    const isSelf = user.id === actorId;
    const postReadScope = this.buildReadablePostScope(actorId);

    const [
      donations,
      donationSummary,
      invites,
      totalInvites,
      totalInvitesDonated,
      socialPosts,
      totalPosts,
      totalComments,
      totalReactions,
      totalShares,
      interactionLogs,
      dailyActivityLogs,
      totalActiveDays,
      friendship,
    ] = await Promise.all([
      this.prisma.donationHistory.findMany({
        where: { donorId: user.id },
        orderBy: { donatedAt: 'desc' },
        take: safeLimit,
        select: {
          id: true,
          bloodGroup: true,
          units: true,
          donatedAt: true,
          locationName: true,
          notes: true,
          request: {
            select: {
              id: true,
              title: true,
              hospitalName: true,
              blood: true,
              status: true,
            },
          },
          confirmedBy: {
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
        },
      }),
      this.prisma.donationHistory.aggregate({
        where: { donorId: user.id },
        _count: {
          _all: true,
        },
        _sum: {
          units: true,
        },
        _max: {
          donatedAt: true,
        },
      }),
      this.prisma.referral.findMany({
        where: { referrerId: user.id },
        orderBy: { referredAt: 'desc' },
        take: safeLimit,
        select: {
          id: true,
          status: true,
          referredAt: true,
          firstDonationAt: true,
          referee: {
            select: {
              id: true,
              slug: true,
              createdAt: true,
              profile: {
                select: {
                  name: true,
                  profileImage: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.referral.count({
        where: { referrerId: user.id },
      }),
      this.prisma.referral.count({
        where: {
          referrerId: user.id,
          status: 'DONATED',
        },
      }),
      this.prisma.post.findMany({
        where: {
          authorId: user.id,
          isArchived: false,
          AND: [postReadScope],
        },
        orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
        take: safeLimit,
        select: {
          id: true,
          content: true,
          mediaUrls: true,
          metadata: true,
          visibility: true,
          commentsEnabled: true,
          isPinned: true,
          createdAt: true,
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
        },
      }),
      this.prisma.post.count({
        where: {
          authorId: user.id,
          isArchived: false,
          AND: [postReadScope],
        },
      }),
      this.prisma.comment.count({
        where: {
          authorId: user.id,
          isDeleted: false,
        },
      }),
      this.prisma.postReaction.count({
        where: {
          userId: user.id,
        },
      }),
      this.prisma.shareLog.count({
        where: {
          sharerId: user.id,
        },
      }),
      this.prisma.interactionLog.findMany({
        where: {
          userId: user.id,
        },
        orderBy: { createdAt: 'desc' },
        take: safeLimit,
        select: {
          id: true,
          type: true,
          score: true,
          postId: true,
          bloodRequestId: true,
          metadata: true,
          createdAt: true,
        },
      }),
      this.prisma.dailyActivityLog.findMany({
        where: {
          userId: user.id,
        },
        orderBy: { date: 'desc' },
        take: safeLimit,
        select: {
          id: true,
          date: true,
          createdAt: true,
        },
      }),
      this.prisma.dailyActivityLog.count({
        where: {
          userId: user.id,
        },
      }),
      isSelf
        ? null
        : this.prisma.friend.findUnique({
            where: {
              pairKey: this.buildPairKey(actorId, user.id),
            },
            select: {
              id: true,
              status: true,
              requesterId: true,
              addresseeId: true,
              blockedById: true,
            },
          }),
    ]);

    const workHistory: WorkHistoryEntry[] = [];

    for (const donation of donations) {
      workHistory.push({
        id: `donation:${donation.id}`,
        type: 'DONATION',
        createdAt: donation.donatedAt,
        title: 'Blood donation completed',
        description: `Donated ${donation.units} unit(s) of ${this.formatBloodGroup(donation.bloodGroup)}.`,
        points: 500,
        metadata: {
          donationId: donation.id,
          requestId: donation.request?.id ?? null,
        },
      });
    }

    for (const invite of invites) {
      const inviteeLabel =
        invite.referee.profile?.name?.trim() || invite.referee.slug || 'Invited donor';

      workHistory.push({
        id: `referral_join:${invite.id}`,
        type: 'REFERRAL_JOIN',
        createdAt: invite.referredAt,
        title: 'New referral joined',
        description: `${inviteeLabel} joined using this referral link.`,
        points: 50,
        metadata: {
          referralId: invite.id,
          refereeId: invite.referee.id,
        },
      });

      if (invite.firstDonationAt) {
        workHistory.push({
          id: `referral_donation:${invite.id}`,
          type: 'REFERRAL_DONATION',
          createdAt: invite.firstDonationAt,
          title: 'Referral donation milestone',
          description: `${inviteeLabel} completed a first donation.`,
          points: 100,
          metadata: {
            referralId: invite.id,
            refereeId: invite.referee.id,
          },
        });
      }
    }

    for (const interaction of interactionLogs) {
      const mappedType = this.mapInteractionType(interaction.type);

      workHistory.push({
        id: `interaction:${interaction.id}`,
        type: mappedType.type,
        createdAt: interaction.createdAt,
        title: mappedType.title,
        description: mappedType.description,
        points: interaction.score,
        metadata: {
          postId: interaction.postId,
          bloodRequestId: interaction.bloodRequestId,
          ...(this.jsonObjectOrEmpty(interaction.metadata) ?? {}),
        },
      });
    }

    for (const dailyActivity of dailyActivityLogs) {
      workHistory.push({
        id: `daily:${dailyActivity.id}`,
        type: 'VOLUNTEER_DAY',
        createdAt: dailyActivity.date,
        title: 'Volunteer activity day',
        description: 'Recorded at least one volunteer action for the day.',
        points: 5,
        metadata: {
          date: dailyActivity.date.toISOString().slice(0, 10),
        },
      });
    }

    workHistory.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const inviteConversionRate =
      totalInvites > 0 ? Math.round((totalInvitesDonated / totalInvites) * 100) : 0;
    const visiblePhoneNumber =
      isSelf || user.profile?.showPhoneNumber ? user.number : null;
    const relationshipStatus = friendship?.status ?? null;
    const relationshipDirection =
      friendship && friendship.status === FriendStatus.PENDING
        ? friendship.requesterId === actorId
          ? 'outgoing'
          : 'incoming'
        : 'none';
    const canSendFriendRequest =
      !isSelf &&
      (user.profile?.allowFriendRequests ?? true) &&
      (!friendship ||
        friendship.status === FriendStatus.CANCELLED ||
        friendship.status === FriendStatus.DECLINED);

    return {
      profile: {
        id: user.id,
        slug: user.slug,
        blood: user.blood,
        role: user.role,
        createdAt: user.createdAt,
        lastDonateDate: user.lastDonateDate,
        referralCode: isSelf ? user.referralCode : null,
        isSelf,
        profile: user.profile,
        rewardAccount: user.rewardAccount,
        organizations: user.foundationMemberships.map((membership) => ({
          role: membership.role,
          joinedAt: membership.joinedAt,
          foundation: membership.foundation,
        })),
        contact: {
          phoneNumber: visiblePhoneNumber,
          phoneVisible: Boolean(visiblePhoneNumber),
          allowDirectMessages: user.profile?.allowDirectMessages ?? true,
          allowFriendRequests: user.profile?.allowFriendRequests ?? true,
        },
        relationship: isSelf
          ? null
          : {
              friendshipId: friendship?.id ?? null,
              status: relationshipStatus,
              direction: relationshipDirection,
              canSendFriendRequest,
              canCancelFriendRequest:
                friendship?.status === FriendStatus.PENDING &&
                friendship.requesterId === actorId,
              canRespondToFriendRequest:
                friendship?.status === FriendStatus.PENDING &&
                friendship.addresseeId === actorId,
              canRemoveFriend: friendship?.status === FriendStatus.ACCEPTED,
              canMessage: user.profile?.allowDirectMessages ?? true,
              blockedById: friendship?.blockedById ?? null,
            },
      },
      stats: {
        totalDonations: donationSummary._count._all,
        totalDonationUnits: donationSummary._sum.units ?? 0,
        lastDonationAt: donationSummary._max.donatedAt ?? null,
        inviteCount: totalInvites,
        inviteDonationCount: totalInvitesDonated,
        inviteConversionRate,
        postCount: totalPosts,
        commentCount: totalComments,
        reactionCount: totalReactions,
        shareCount: totalShares,
        activeDaysCount: totalActiveDays,
      },
      donations,
      invites,
      socialPosts,
      workHistory: workHistory.slice(0, safeLimit * 3),
    };
  }

  async searchDonors(
    bloodGroup?: BloodGroup,
    searchText?: string,
    division?: string,
    district?: string,
    thana?: string,
    availability?: 'ALL' | 'AVAILABLE' | 'UNAVAILABLE',
    lastDonation?: LastDonationFilter,
    donationEligibility?: DonationEligibilityFilter,
    lastDonationFrom?: string,
    lastDonationTo?: string,
    availableOnly = true,
    page = 1,
    limit = 20,
    accountStatus: AccountStatusFilter = 'ACTIVE',
  ) {
    const skip = (page - 1) * limit;
    const normalizedSearch = searchText?.trim();

    const profileWhere: Prisma.UserProfileWhereInput = {
      division,
      district,
      thana,
    };

    if (availability === 'AVAILABLE') {
      profileWhere.isAvailable = true;
    } else if (availability === 'UNAVAILABLE') {
      profileWhere.isAvailable = false;
    } else if (availableOnly) {
      profileWhere.isAvailable = true;
    }

    const searchWhere: Prisma.UserWhereInput | undefined = normalizedSearch
      ? {
          OR: [
            {
              slug: {
                contains: normalizedSearch,
                mode: 'insensitive',
              },
            },
            {
              profile: {
                is: {
                  name: {
                    contains: normalizedSearch,
                    mode: 'insensitive',
                  },
                },
              },
            },
            {
              profile: {
                is: {
                  district: {
                    contains: normalizedSearch,
                    mode: 'insensitive',
                  },
                },
              },
            },
            {
              profile: {
                is: {
                  division: {
                    contains: normalizedSearch,
                    mode: 'insensitive',
                  },
                },
              },
            },
          ],
        }
      : undefined;

    const andWhere = [
      this.buildLastDonationCondition(lastDonation),
      this.buildDonationEligibilityCondition(donationEligibility),
      this.buildLastDonationRangeCondition(lastDonationFrom, lastDonationTo),
      searchWhere,
    ].filter(Boolean) as Prisma.UserWhereInput[];

    const where: Prisma.UserWhereInput = {
      role: UserRole.DONOR,
      blood: bloodGroup,
      profile: profileWhere,
      AND: andWhere.length ? andWhere : undefined,
      ...this.buildAccountStatusCondition(accountStatus),
    };

    const [donors, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          slug: true,
          blood: true,
          isActive: true,
          isBanned: true,
          lastDonateDate: true,
          createdAt: true,
          profile: {
            select: {
              name: true,
              gender: true,
              profileImage: true,
              division: true,
              district: true,
              thana: true,
              totalDonated: true,
              isAvailable: true,
              badgeLevel: true,
              isRareGroup: true,
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      data: donors,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findByQrCode(qrCode: string) {
    const user = await this.prisma.user.findUnique({
      where: { qrCode },
      select: {
        id: true,
        slug: true,
        blood: true,
        lastDonateDate: true,
        profile: {
          select: {
            name: true,
            gender: true,
            profileImage: true,
            division: true,
            district: true,
            totalDonated: true,
            badgeLevel: true,
            isRareGroup: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('Invalid QR code.');
    }

    return user;
  }

  async adminUpdateUser(
    targetUserId: string,
    data: { isActive?: boolean; isBanned?: boolean; role?: UserRole },
    actor: AuthUser,
  ) {
    if (!this.isAdmin(actor.role)) {
      throw new ForbiddenException('Only admins can update user status.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    return this.prisma.user.update({
      where: { id: targetUserId },
      data: {
        isActive: data.isActive,
        isBanned: data.isBanned,
        role: data.role,
      },
      select: {
        id: true,
        slug: true,
        email: true,
        role: true,
        isActive: true,
        isBanned: true,
      },
    });
  }

  private isAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    );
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

  private assertProfileVisibility(isActive: boolean, isBanned: boolean): void {
    if (isBanned) {
      throw new ForbiddenException('This user is banned.');
    }

    if (!isActive) {
      throw new ForbiddenException('This user is deactivated.');
    }
  }

  private buildPairKey(firstUserId: string, secondUserId: string): string {
    return [firstUserId, secondUserId].sort().join(':');
  }

  private mapInteractionType(type: InteractionType): {
    type: WorkHistoryEntryType;
    title: string;
    description: string;
  } {
    if (type === InteractionType.REACTION) {
      return {
        type: 'SOCIAL_REACTION',
        title: 'Post reaction',
        description: 'Reacted to community content.',
      };
    }

    if (type === InteractionType.COMMENT) {
      return {
        type: 'SOCIAL_COMMENT',
        title: 'Comment posted',
        description: 'Added a comment on community content.',
      };
    }

    return {
      type: 'SOCIAL_SHARE',
      title: 'Content shared',
      description: 'Shared a post or blood request.',
    };
  }

  private jsonObjectOrEmpty(
    value: Prisma.JsonValue | null,
  ): Record<string, unknown> | null {
    if (!value || Array.isArray(value) || typeof value !== 'object') {
      return null;
    }

    return value as Record<string, unknown>;
  }

  private formatBloodGroup(group: BloodGroup): string {
    return group.replace('_POS', '+').replace('_NEG', '-');
  }

  private clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) {
      return min;
    }

    return Math.min(Math.max(value, min), max);
  }

  private buildLastDonationCondition(
    filter: LastDonationFilter | undefined,
  ): Prisma.UserWhereInput | undefined {
    const now = new Date();

    if (!filter || filter === 'ALL') {
      return undefined;
    }

    if (filter === 'NEVER') {
      return {
        lastDonateDate: null,
      };
    }

    if (filter === 'WITHIN_3M') {
      return {
        lastDonateDate: { gte: this.shiftMonths(now, -3) },
      };
    }

    if (filter === 'WITHIN_6M') {
      return {
        lastDonateDate: { gte: this.shiftMonths(now, -6) },
      };
    }

    if (filter === 'WITHIN_12M') {
      return {
        lastDonateDate: { gte: this.shiftMonths(now, -12) },
      };
    }

    if (filter === 'OVER_12M') {
      return {
        lastDonateDate: { lt: this.shiftMonths(now, -12) },
      };
    }

    return undefined;
  }

  private buildAccountStatusCondition(
    filter: AccountStatusFilter,
  ): Prisma.UserWhereInput {
    if (filter === 'ALL') {
      return {};
    }

    if (filter === 'DEACTIVATED') {
      return {
        isActive: false,
        isBanned: false,
      };
    }

    if (filter === 'BANNED') {
      return {
        isBanned: true,
      };
    }

    return {
      isActive: true,
      isBanned: false,
    };
  }

  private buildDonationEligibilityCondition(
    filter: DonationEligibilityFilter | undefined,
  ): Prisma.UserWhereInput | undefined {
    if (!filter || filter === 'ALL') {
      return undefined;
    }

    const cutoff = this.shiftDays(new Date(), -90);

    if (filter === 'ELIGIBLE_NOW') {
      return {
        OR: [
          {
            lastDonateDate: null,
          },
          {
            lastDonateDate: {
              lte: cutoff,
            },
          },
        ],
      };
    }

    return {
      lastDonateDate: {
        gt: cutoff,
      },
    };
  }

  private buildLastDonationRangeCondition(
    fromText: string | undefined,
    toText: string | undefined,
  ): Prisma.UserWhereInput | undefined {
    const from = fromText?.trim();
    const to = toText?.trim();

    if (!from && !to) {
      return undefined;
    }

    const fromDate = from
      ? this.parseDateOnlyOrThrow(from, 'lastDonationFrom')
      : undefined;
    const toDate = to
      ? this.parseDateOnlyOrThrow(to, 'lastDonationTo')
      : undefined;

    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException(
        'lastDonationFrom cannot be later than lastDonationTo.',
      );
    }

    const dateFilter: Prisma.DateTimeNullableFilter = {};
    if (fromDate) {
      dateFilter.gte = fromDate;
    }
    if (toDate) {
      const nextDay = new Date(toDate);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      dateFilter.lt = nextDay;
    }

    return {
      lastDonateDate: dateFilter,
    };
  }

  private shiftMonths(base: Date, amount: number): Date {
    const next = new Date(base);
    next.setMonth(next.getMonth() + amount);
    return next;
  }

  private shiftDays(base: Date, amount: number): Date {
    const next = new Date(base);
    next.setDate(next.getDate() + amount);
    return next;
  }

  private parseDateOnlyOrThrow(value: string, fieldName: string): Date {
    const normalized = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
      throw new BadRequestException(
        `Invalid ${fieldName}. Use YYYY-MM-DD format.`,
      );
    }

    const parsed = new Date(`${normalized}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(
        `Invalid ${fieldName}. Use YYYY-MM-DD format.`,
      );
    }

    return parsed;
  }

  private normalizeOptionalRequestId(
    value: string | undefined,
  ): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private async assertRequestTrackingAccess(
    userId: string,
    requestId: string,
  ): Promise<void> {
    const request = await this.prisma.bloodRequest.findFirst({
      where: {
        id: requestId,
        OR: [
          {
            creatorId: userId,
          },
          {
            donors: {
              some: {
                donorId: userId,
              },
            },
          },
        ],
      },
      select: {
        id: true,
      },
    });

    if (!request) {
      throw new ForbiddenException(
        'You can only track location for requests you created or responded to.',
      );
    }
  }
}

