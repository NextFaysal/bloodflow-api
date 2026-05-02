import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InteractionType,
  NotificationType,
  PostReactionType,
  ShareContentType,
  SharePlatform,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { extractMentionSlugs } from '../../common/social/mention.util';
import { RuntimeSettingsService } from '../../common/runtime-settings/runtime-settings.service';
import { CommentService } from '../comment/comment.service';
import { NotificationService } from '../notification/notification.service';
import { PostService } from '../post/post.service';
import { VolunteerActivityService } from '../volunteer/volunteer.activity.service';
import { ReactPostDto } from './dto/react-post.dto';
import { ShareContentDto } from './dto/share-content.dto';
import { SocialCommentDto } from './dto/social-comment.dto';

const REACTION_SOCIAL_POINTS = 1;
const COMMENT_SOCIAL_POINTS = 3;

const REACTION_SCORE: Record<PostReactionType, number> = {
  LIKE: 2,
  CARE: 2,
  SUPPORT: 1,
};

const SHARE_POINTS: Record<SharePlatform, number> = {
  FACEBOOK: 15,
  WHATSAPP: 15,
  BLOG: 10,
};

@Injectable()
export class SocialInteractionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly runtimeSettingsService: RuntimeSettingsService,
    private readonly postService: PostService,
    private readonly commentService: CommentService,
    private readonly volunteerActivityService: VolunteerActivityService,
    private readonly notificationService: NotificationService,
    private readonly realtimeService: RealtimeService,
  ) {}

  async react(actorId: string, dto: ReactPostDto) {
    const post = await this.postService.findReadablePostOrThrow(dto.postId, actorId);
    const actorLabel = await this.getActorLabel(actorId);

    const existing = await this.prisma.postReaction.findUnique({
      where: {
        postId_userId: {
          postId: dto.postId,
          userId: actorId,
        },
      },
    });

    if (existing && existing.type === dto.type) {
      await this.prisma.postReaction.delete({
        where: { id: existing.id },
      });
      this.emitReactionUpdatedRealtime({
        actorId,
        postAuthorId: post.authorId,
        postId: dto.postId,
      });

      return {
        status: 'REMOVED',
        reaction: null,
        points: {
          awardedSocialPoints: 0,
          capReached: false,
        },
      };
    }

    const reaction = existing
      ? await this.prisma.postReaction.update({
          where: { id: existing.id },
          data: { type: dto.type },
        })
      : await this.prisma.postReaction.create({
          data: {
            postId: dto.postId,
            userId: actorId,
            type: dto.type,
          },
        });

    const points = !existing
      ? await this.volunteerActivityService.registerSocialAction({
          userId: actorId,
          actionKey: 'REACTION',
          requestedPoints: REACTION_SOCIAL_POINTS,
          referenceId: dto.postId,
        })
      : null;

    await this.prisma.interactionLog.create({
      data: {
        userId: actorId,
        type: InteractionType.REACTION,
        postId: dto.postId,
        score: REACTION_SCORE[dto.type],
      },
    });

    if (post.authorId !== actorId) {
      await this.notificationService.create({
        userId: post.authorId,
        type: NotificationType.COMMUNITY,
        title: 'New reaction',
        body: `${actorLabel} reacted to your post.`,
        data: {
          postId: dto.postId,
          reactionType: dto.type,
          actorId,
        },
      });
    }
    this.emitReactionUpdatedRealtime({
      actorId,
      postAuthorId: post.authorId,
      postId: dto.postId,
    });

    return {
      status: existing ? 'UPDATED' : 'CREATED',
      reaction,
      points: points
        ? {
            awardedSocialPoints: points.awardedSocialPoints,
            capReached: points.capReached,
            weeklyActionPoints: points.weeklyActionPoints,
          }
        : {
            awardedSocialPoints: 0,
            capReached: false,
          },
    };
  }

  async comment(actorId: string, dto: SocialCommentDto) {
    const post = await this.postService.findReadablePostOrThrow(dto.postId, actorId);
    const actorLabel = await this.getActorLabel(actorId);

    const createdComment = await this.commentService.create(actorId, {
      postId: dto.postId,
      parentId: dto.parentId,
      content: dto.content,
    });

    const points = await this.volunteerActivityService.registerSocialAction({
      userId: actorId,
      actionKey: 'COMMENT',
      requestedPoints: COMMENT_SOCIAL_POINTS,
      referenceId: createdComment.id,
    });

    await this.prisma.interactionLog.create({
      data: {
        userId: actorId,
        type: InteractionType.COMMENT,
        postId: dto.postId,
        score: COMMENT_SOCIAL_POINTS,
        metadata: {
          parentId: dto.parentId ?? null,
          commentId: createdComment.id,
        },
      },
    });

    if (post.authorId !== actorId) {
      await this.notificationService.create({
        userId: post.authorId,
        type: NotificationType.COMMUNITY,
        title: 'New comment',
        body: `${actorLabel} commented on your post.`,
        data: {
          postId: dto.postId,
          commentId: createdComment.id,
          actorId,
        },
      });
    }

    await this.notifyCommentMentions({
      actorId,
      actorLabel,
      postId: dto.postId,
      content: dto.content,
      ignoreUserIds: [post.authorId],
    });
    this.emitCommentCreatedRealtime({
      actorId,
      postAuthorId: post.authorId,
      comment: createdComment,
    });

    return {
      comment: createdComment,
      points: {
        awardedSocialPoints: points.awardedSocialPoints,
        awardedDailyPoints: points.awardedDailyPoints,
        awardedStreakPoints: points.awardedStreakPoints,
        capReached: points.capReached,
        weeklyActionPoints: points.weeklyActionPoints,
      },
    };
  }

  async share(actorId: string, dto: ShareContentDto) {
    const contentOwnerId = await this.resolveContentOwner(actorId, dto.contentId, dto.contentType);
    const actorLabel = await this.getActorLabel(actorId);
    const shareUrl = await this.buildShareUrl(
      actorId,
      dto.contentId,
      dto.contentType,
      dto.platform,
    );
    const deepLink = this.buildDeepLink(dto.platform, shareUrl, dto.message);

    const created = await this.prisma.shareLog.create({
      data: {
        sharerId: actorId,
        contentId: dto.contentId,
        contentType: dto.contentType,
        platform: dto.platform,
        shareUrl,
        deepLink,
      },
    });

    const socialPoints = SHARE_POINTS[dto.platform];
    const points = await this.volunteerActivityService.registerSocialAction({
      userId: actorId,
      actionKey: `SHARE_${dto.platform}`,
      requestedPoints: socialPoints,
      referenceId: created.id,
    });

    await this.prisma.interactionLog.create({
      data: {
        userId: actorId,
        type: InteractionType.SHARE,
        postId: dto.contentType === ShareContentType.POST ? dto.contentId : null,
        bloodRequestId:
          dto.contentType === ShareContentType.BLOOD_REQUEST ? dto.contentId : null,
        score: socialPoints,
        metadata: {
          platform: dto.platform,
          shareId: created.id,
        },
      },
    });

    if (contentOwnerId && contentOwnerId !== actorId) {
      const channelLabel = dto.platform.toLowerCase();
      await this.notificationService.create({
        userId: contentOwnerId,
        type: NotificationType.COMMUNITY,
        title: 'Post shared',
        body: `${actorLabel} shared your content to ${channelLabel}.`,
        data: {
          contentId: dto.contentId,
          contentType: dto.contentType,
          platform: dto.platform,
          shareId: created.id,
          actorId,
        },
      });
    }

    return {
      share: created,
      points: {
        awardedSocialPoints: points.awardedSocialPoints,
        awardedDailyPoints: points.awardedDailyPoints,
        awardedStreakPoints: points.awardedStreakPoints,
        capReached: points.capReached,
        weeklyActionPoints: points.weeklyActionPoints,
      },
    };
  }

  private async resolveContentOwner(
    actorId: string,
    contentId: string,
    contentType: ShareContentType,
  ): Promise<string | null> {
    if (contentType === ShareContentType.POST) {
      const post = await this.postService.findReadablePostOrThrow(contentId, actorId);
      return post.authorId;
    }

    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: contentId },
      select: {
        id: true,
        creatorId: true,
      },
    });

    if (!request) {
      throw new NotFoundException('Blood request not found.');
    }

    return request.creatorId;
  }

  private async getActorLabel(actorId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: {
        slug: true,
        profile: {
          select: {
            name: true,
          },
        },
      },
    });

    if (!user) {
      return 'Someone';
    }

    return user.profile?.name?.trim() || user.slug || 'Someone';
  }

  private async buildShareUrl(
    sharerId: string,
    contentId: string,
    contentType: ShareContentType,
    platform: SharePlatform,
  ): Promise<string> {
    const baseUrl = await this.normalizedBaseUrl();
    const path = contentType === ShareContentType.BLOOD_REQUEST
      ? `/request/${contentId}`
      : `/post/${contentId}`;

    const url = new URL(path, baseUrl);
    url.searchParams.set('ref', sharerId);
    url.searchParams.set('utm_source', 'share');
    url.searchParams.set('utm_medium', platform.toLowerCase());
    return url.toString();
  }

  private buildDeepLink(
    platform: SharePlatform,
    shareUrl: string,
    message?: string,
  ): string {
    if (platform === SharePlatform.FACEBOOK) {
      return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`;
    }

    if (platform === SharePlatform.WHATSAPP) {
      const text = message?.trim() || 'Please help by sharing this BloodFlow link:';
      return `https://wa.me/?text=${encodeURIComponent(`${text} ${shareUrl}`)}`;
    }

    return shareUrl;
  }

  private async normalizedBaseUrl(): Promise<string> {
    const runtimeSettings = await this.runtimeSettingsService.getSettings();
    const base =
      runtimeSettings.appBaseUrlOverride ??
      this.configService.get<string>('APP_BASE_URL') ??
      'https://bloodflow.com.bd';
    return base.endsWith('/') ? base : `${base}/`;
  }

  private async notifyCommentMentions(input: {
    actorId: string;
    actorLabel: string;
    postId: string;
    content: string;
    ignoreUserIds: string[];
  }): Promise<void> {
    const mentionSlugs = extractMentionSlugs(input.content);
    if (mentionSlugs.length === 0) {
      return;
    }

    const mentionedUsers = await this.prisma.user.findMany({
      where: {
        slug: {
          in: mentionSlugs,
        },
      },
      select: {
        id: true,
        slug: true,
      },
    });

    const ignoreSet = new Set(input.ignoreUserIds);
    ignoreSet.add(input.actorId);

    const notifications: Array<{
      userId: string;
      title: string;
      body: string;
      type: NotificationType;
      data: Record<string, unknown>;
    }> = [];

    for (const mentionedUser of mentionedUsers) {
      if (ignoreSet.has(mentionedUser.id)) {
        continue;
      }

      try {
        await this.postService.findReadablePostOrThrow(input.postId, mentionedUser.id);
      } catch {
        continue;
      }

      notifications.push({
        userId: mentionedUser.id,
        type: NotificationType.COMMUNITY,
        title: 'Mentioned in a comment',
        body: `${input.actorLabel} mentioned you in a comment.`,
        data: {
          postId: input.postId,
          actorId: input.actorId,
          mentionedSlug: mentionedUser.slug,
        },
      });
    }

    if (notifications.length > 0) {
      await this.notificationService.createMany(notifications);
    }
  }

  private emitCommentCreatedRealtime(input: {
    actorId: string;
    postAuthorId: string;
    comment: {
      id: string;
      postId: string;
      parentId: string | null;
      authorId: string;
      createdAt: Date;
      parent?: {
        authorId: string;
      } | null;
    };
  }) {
    const recipientIds = new Set<string>([input.actorId, input.postAuthorId]);
    const parentAuthorId = input.comment.parent?.authorId;
    if (typeof parentAuthorId === 'string' && parentAuthorId.trim().length > 0) {
      recipientIds.add(parentAuthorId);
    }

    this.realtimeService.emitToUsers([...recipientIds], 'social.comment.created', {
      postId: input.comment.postId,
      comment: input.comment,
    });
  }

  private emitReactionUpdatedRealtime(input: {
    actorId: string;
    postAuthorId: string;
    postId: string;
  }) {
    const recipientIds = new Set<string>([input.actorId, input.postAuthorId]);

    this.realtimeService.emitToUsers([...recipientIds], 'social.reaction.updated', {
      postId: input.postId,
    });
  }
}
