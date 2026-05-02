import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FriendStatus, NotificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { FriendResponseAction } from './dto/respond-friend-request.dto';

type FriendListType =
  | 'all'
  | 'incoming'
  | 'outgoing'
  | 'accepted'
  | 'blocked';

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

const friendInclude = {
  requester: {
    select: userPreviewSelect,
  },
  addressee: {
    select: userPreviewSelect,
  },
  blockedBy: {
    select: userPreviewSelect,
  },
} satisfies Prisma.FriendInclude;

type FriendWithUsers = Prisma.FriendGetPayload<{
  include: typeof friendInclude;
}>;

@Injectable()
export class FriendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
  ) {}

  async sendRequest(actorId: string, targetUserId: string) {
    if (actorId === targetUserId) {
      throw new BadRequestException('You cannot send a friend request to yourself.');
    }

    await this.assertUserExists(targetUserId);
    const pairKey = this.buildPairKey(actorId, targetUserId);

    const existing = await this.prisma.friend.findUnique({
      where: { pairKey },
      include: friendInclude,
    });

    if (!existing) {
      await this.assertTargetAllowsFriendRequests(targetUserId);
      const created = await this.prisma.friend.create({
        data: {
          pairKey,
          requesterId: actorId,
          addresseeId: targetUserId,
          status: FriendStatus.PENDING,
        },
        include: friendInclude,
      });
      await this.emitRequestNotification(created);
      return created;
    }

    if (existing.status === FriendStatus.PENDING) {
      if (existing.requesterId === actorId) {
        throw new ConflictException('Friend request is already pending.');
      }
      throw new BadRequestException('This user already sent you a friend request.');
    }

    if (existing.status === FriendStatus.ACCEPTED) {
      throw new ConflictException('You are already friends.');
    }

    if (existing.status === FriendStatus.BLOCKED) {
      if (existing.blockedById === actorId) {
        throw new BadRequestException(
          'Unblock this user first before sending a new friend request.',
        );
      }
      throw new ForbiddenException(
        'You cannot send a request because this user has blocked you.',
      );
    }

    await this.assertTargetAllowsFriendRequests(targetUserId);

    const updated = await this.prisma.friend.update({
      where: { id: existing.id },
      data: {
        requesterId: actorId,
        addresseeId: targetUserId,
        status: FriendStatus.PENDING,
        respondedAt: null,
        blockedById: null,
        blockedAt: null,
      },
      include: friendInclude,
    });
    await this.emitRequestNotification(updated);
    return updated;
  }

  async listForUser(
    actorId: string,
    type: FriendListType,
    page = 1,
    limit = 20,
  ) {
    const skip = (page - 1) * limit;
    const where = this.buildListWhere(actorId, type);

    const [rows, total] = await Promise.all([
      this.prisma.friend.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ updatedAt: 'desc' }],
        include: friendInclude,
      }),
      this.prisma.friend.count({ where }),
    ]);

    return {
      data: rows.map((row) => this.toUserView(row, actorId)),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async respondToRequest(
    friendId: string,
    actorId: string,
    action: FriendResponseAction,
  ) {
    const friend = await this.prisma.friend.findUnique({
      where: { id: friendId },
      include: friendInclude,
    });

    if (!friend) {
      throw new NotFoundException('Friend request not found.');
    }

    if (friend.addresseeId !== actorId) {
      throw new ForbiddenException('Only the request receiver can respond.');
    }

    if (friend.status !== FriendStatus.PENDING) {
      throw new BadRequestException('Only pending requests can be responded to.');
    }

    return this.prisma.friend.update({
      where: { id: friendId },
      data: {
        status:
          action === FriendResponseAction.ACCEPT
            ? FriendStatus.ACCEPTED
            : FriendStatus.DECLINED,
        respondedAt: new Date(),
      },
      include: friendInclude,
    });
  }

  async cancelRequest(friendId: string, actorId: string) {
    const friend = await this.prisma.friend.findUnique({
      where: { id: friendId },
      include: friendInclude,
    });

    if (!friend) {
      throw new NotFoundException('Friend request not found.');
    }

    if (friend.requesterId !== actorId) {
      throw new ForbiddenException('Only the requester can cancel this request.');
    }

    if (friend.status !== FriendStatus.PENDING) {
      throw new BadRequestException('Only pending requests can be cancelled.');
    }

    return this.prisma.friend.update({
      where: { id: friendId },
      data: {
        status: FriendStatus.CANCELLED,
        respondedAt: new Date(),
      },
      include: friendInclude,
    });
  }

  async removeFriend(friendId: string, actorId: string) {
    const friend = await this.prisma.friend.findUnique({
      where: { id: friendId },
      include: friendInclude,
    });

    if (!friend) {
      throw new NotFoundException('Friend relation not found.');
    }

    if (friend.requesterId !== actorId && friend.addresseeId !== actorId) {
      throw new ForbiddenException('You cannot modify this friend relation.');
    }

    if (friend.status !== FriendStatus.ACCEPTED) {
      throw new BadRequestException('Only accepted friends can be removed.');
    }

    return this.prisma.friend.update({
      where: { id: friendId },
      data: {
        status: FriendStatus.CANCELLED,
        respondedAt: new Date(),
      },
      include: friendInclude,
    });
  }

  async blockUser(actorId: string, targetUserId: string) {
    if (actorId === targetUserId) {
      throw new BadRequestException('You cannot block yourself.');
    }

    await this.assertUserExists(targetUserId);
    const pairKey = this.buildPairKey(actorId, targetUserId);

    const existing = await this.prisma.friend.findUnique({
      where: { pairKey },
      include: friendInclude,
    });

    if (!existing) {
      return this.prisma.friend.create({
        data: {
          pairKey,
          requesterId: actorId,
          addresseeId: targetUserId,
          status: FriendStatus.BLOCKED,
          blockedById: actorId,
          blockedAt: new Date(),
          respondedAt: new Date(),
        },
        include: friendInclude,
      });
    }

    return this.prisma.friend.update({
      where: { id: existing.id },
      data: {
        requesterId: actorId,
        addresseeId: targetUserId,
        status: FriendStatus.BLOCKED,
        blockedById: actorId,
        blockedAt: new Date(),
        respondedAt: new Date(),
      },
      include: friendInclude,
    });
  }

  async unblockUser(actorId: string, targetUserId: string) {
    if (actorId === targetUserId) {
      throw new BadRequestException('You cannot unblock yourself.');
    }

    const pairKey = this.buildPairKey(actorId, targetUserId);
    const friend = await this.prisma.friend.findUnique({
      where: { pairKey },
      include: friendInclude,
    });

    if (!friend) {
      throw new NotFoundException('Block relation not found.');
    }

    if (friend.status !== FriendStatus.BLOCKED || friend.blockedById !== actorId) {
      throw new ForbiddenException('You can only unblock users you previously blocked.');
    }

    await this.prisma.friend.delete({
      where: { id: friend.id },
    });

    return {
      targetUserId,
      unblocked: true,
    };
  }

  private buildPairKey(firstUserId: string, secondUserId: string): string {
    return [firstUserId, secondUserId].sort().join(':');
  }

  private buildListWhere(
    actorId: string,
    type: FriendListType,
  ): Prisma.FriendWhereInput {
    if (type === 'incoming') {
      return {
        addresseeId: actorId,
        status: FriendStatus.PENDING,
      };
    }

    if (type === 'outgoing') {
      return {
        requesterId: actorId,
        status: FriendStatus.PENDING,
      };
    }

    if (type === 'accepted') {
      return {
        status: FriendStatus.ACCEPTED,
        OR: [{ requesterId: actorId }, { addresseeId: actorId }],
      };
    }

    if (type === 'blocked') {
      return {
        status: FriendStatus.BLOCKED,
        OR: [{ requesterId: actorId }, { addresseeId: actorId }],
      };
    }

    return {
      OR: [{ requesterId: actorId }, { addresseeId: actorId }],
    };
  }

  private toUserView(friend: FriendWithUsers, actorId: string) {
    const peer = friend.requesterId === actorId ? friend.addressee : friend.requester;
    const direction =
      friend.status === FriendStatus.PENDING
        ? friend.requesterId === actorId
          ? 'outgoing'
          : 'incoming'
        : 'none';

    return {
      id: friend.id,
      status: friend.status,
      pairKey: friend.pairKey,
      requesterId: friend.requesterId,
      addresseeId: friend.addresseeId,
      blockedById: friend.blockedById,
      blockedAt: friend.blockedAt,
      respondedAt: friend.respondedAt,
      createdAt: friend.createdAt,
      updatedAt: friend.updatedAt,
      direction,
      peer,
      requester: friend.requester,
      addressee: friend.addressee,
    };
  }

  private async assertUserExists(userId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        isBanned: true,
      },
    });

    if (!target || !target.isActive || target.isBanned) {
      throw new NotFoundException('Target user not found.');
    }
  }

  private async assertTargetAllowsFriendRequests(targetUserId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        profile: {
          select: {
            allowFriendRequests: true,
          },
        },
      },
    });

    if (!target) {
      throw new NotFoundException('Target user not found.');
    }

    if (target.profile?.allowFriendRequests === false) {
      throw new ForbiddenException(
        'This user is not accepting friend requests right now.',
      );
    }
  }

  private async emitRequestNotification(friend: FriendWithUsers) {
    const requesterName =
      friend.requester.profile?.name || friend.requester.slug || 'Someone';

    await this.notificationService.create({
      userId: friend.addresseeId,
      title: 'New friend request',
      body: `${requesterName} sent you a friend request.`,
      type: NotificationType.SYSTEM,
      data: {
        friendId: friend.id,
        requesterId: friend.requesterId,
        requesterSlug: friend.requester.slug,
      },
    });
  }
}
