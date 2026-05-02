import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FriendStatus,
  GroupMemberRole,
  NotificationType,
  PostVisibility,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { extractMentionSlugs } from '../../common/social/mention.util';
import { NotificationService } from '../notification/notification.service';
import { CreatePostDto } from './dto/create-post.dto';
import { UpdatePostDto } from './dto/update-post.dto';

type ListPostsOptions = {
  mine: boolean;
  groupId?: string;
  authorId?: string;
  visibility?: PostVisibility;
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

const postInclude = {
  author: {
    select: userPreviewSelect,
  },
  group: {
    select: {
      id: true,
      slug: true,
      name: true,
      visibility: true,
      isActive: true,
    },
  },
  _count: {
    select: {
      comments: true,
    },
  },
} satisfies Prisma.PostInclude;

type PostWithRelations = Prisma.PostGetPayload<{
  include: typeof postInclude;
}>;

type ReadablePost = {
  id: string;
  authorId: string;
  groupId: string | null;
  visibility: PostVisibility;
  commentsEnabled: boolean;
  isArchived: boolean;
};

@Injectable()
export class PostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
  ) {}

  async create(actorId: string, dto: CreatePostDto): Promise<PostWithRelations> {
    const content = dto.content.trim();
    if (content.length === 0) {
      throw new BadRequestException('Post content cannot be empty.');
    }

    const mediaUrls = this.normalizeMediaUrls(dto.mediaUrls);
    const groupId = dto.groupId?.trim();

    let visibility = dto.visibility ?? PostVisibility.PUBLIC;
    if (groupId) {
      await this.assertGroupMembership(groupId, actorId);
      visibility = PostVisibility.GROUP;
    } else if (visibility === PostVisibility.GROUP) {
      throw new BadRequestException('GROUP visibility requires groupId.');
    }

    try {
      const created = await this.prisma.post.create({
        data: {
          authorId: actorId,
          groupId,
          visibility,
          content,
          mediaUrls,
          metadata: dto.metadata as Prisma.InputJsonValue | undefined,
          commentsEnabled: dto.commentsEnabled ?? true,
        },
        include: postInclude,
      });

      await this.notifyPostMentions({
        actorId,
        post: created,
        content,
        previousMentions: [],
      });

      return created;
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(actorId: string, options: ListPostsOptions) {
    const skip = (options.page - 1) * options.limit;

    const where: Prisma.PostWhereInput = {
      isArchived: false,
      authorId: options.mine ? actorId : options.authorId,
      groupId: options.groupId,
      visibility: options.visibility,
    };

    if (options.groupId) {
      await this.assertGroupMembership(options.groupId, actorId);
    } else if (!options.mine) {
      where.AND = [this.buildReadScopeWhere(actorId)];
    }

    const [data, total] = await Promise.all([
      this.prisma.post.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
        include: postInclude,
      }),
      this.prisma.post.count({ where }),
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

  async getById(postId: string, actorId: string): Promise<PostWithRelations> {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      include: postInclude,
    });

    if (!post || post.isArchived) {
      throw new NotFoundException('Post not found.');
    }

    const canRead = await this.canReadPost(post, actorId);
    if (!canRead) {
      throw new ForbiddenException('You do not have access to this post.');
    }

    return post;
  }

  async update(postId: string, actorId: string, dto: UpdatePostDto) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        groupId: true,
        visibility: true,
        isArchived: true,
        content: true,
      },
    });

    if (!post || post.isArchived) {
      throw new NotFoundException('Post not found.');
    }

    await this.assertCanManagePost(post, actorId);

    if (dto.visibility === PostVisibility.GROUP && !post.groupId) {
      throw new BadRequestException('GROUP visibility requires groupId.');
    }

    if (post.groupId && dto.visibility && dto.visibility !== PostVisibility.GROUP) {
      throw new BadRequestException('Group posts must keep GROUP visibility.');
    }

    const content =
      dto.content !== undefined ? this.assertContent(dto.content) : undefined;

    const updated = await this.prisma.post.update({
      where: { id: postId },
      data: {
        visibility: dto.visibility,
        content,
        mediaUrls:
          dto.mediaUrls !== undefined
            ? this.normalizeMediaUrls(dto.mediaUrls)
            : undefined,
        metadata: dto.metadata as Prisma.InputJsonValue | undefined,
        commentsEnabled: dto.commentsEnabled,
        isPinned: dto.isPinned,
      },
    });

    if (content !== undefined) {
      await this.notifyPostMentions({
        actorId,
        post: {
          id: updated.id,
          authorId: post.authorId,
          groupId: post.groupId,
          visibility: updated.visibility ?? post.visibility,
        },
        content,
        previousMentions: extractMentionSlugs(post.content),
      });
    }

    return this.getById(updated.id, actorId);
  }

  async remove(postId: string, actorId: string) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        groupId: true,
        visibility: true,
        isArchived: true,
      },
    });

    if (!post || post.isArchived) {
      throw new NotFoundException('Post not found.');
    }

    await this.assertCanManagePost(post, actorId);

    await this.prisma.post.update({
      where: { id: postId },
      data: {
        isArchived: true,
        content: '[deleted]',
        mediaUrls: [],
        isPinned: false,
        commentsEnabled: false,
      },
    });

    return { id: postId, deleted: true };
  }

  async findReadablePostOrThrow(postId: string, actorId: string): Promise<ReadablePost> {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        groupId: true,
        visibility: true,
        commentsEnabled: true,
        isArchived: true,
      },
    });

    if (!post || post.isArchived) {
      throw new NotFoundException('Post not found.');
    }

    const canRead = await this.canReadPost(post, actorId);
    if (!canRead) {
      throw new ForbiddenException('You do not have access to this post.');
    }

    return post;
  }

  async hasGroupManagementRole(groupId: string, actorId: string): Promise<boolean> {
    const membership = await this.prisma.communityGroupMember.findFirst({
      where: {
        groupId,
        userId: actorId,
        role: {
          in: [GroupMemberRole.OWNER, GroupMemberRole.ADMIN, GroupMemberRole.MODERATOR],
        },
      },
      select: { id: true },
    });

    return Boolean(membership);
  }

  private assertContent(raw: string): string {
    const value = raw.trim();
    if (value.length === 0) {
      throw new BadRequestException('Post content cannot be empty.');
    }
    return value;
  }

  private normalizeMediaUrls(mediaUrls?: string[]): string[] {
    if (!mediaUrls) {
      return [];
    }

    return mediaUrls
      .map((url) => url.trim())
      .filter((url) => url.length > 0);
  }

  private buildReadScopeWhere(actorId: string): Prisma.PostWhereInput {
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

  private async canReadPost(
    post: Pick<ReadablePost, 'authorId' | 'groupId' | 'visibility'>,
    actorId: string,
  ): Promise<boolean> {
    if (post.authorId === actorId) {
      return true;
    }

    if (post.groupId) {
      const membership = await this.prisma.communityGroupMember.findUnique({
        where: {
          groupId_userId: {
            groupId: post.groupId,
            userId: actorId,
          },
        },
        select: { id: true },
      });

      return Boolean(membership);
    }

    if (post.visibility === PostVisibility.PUBLIC) {
      return true;
    }

    if (post.visibility !== PostVisibility.FRIENDS) {
      return false;
    }

    const friendship = await this.prisma.friend.findFirst({
      where: {
        status: FriendStatus.ACCEPTED,
        OR: [
          {
            requesterId: post.authorId,
            addresseeId: actorId,
          },
          {
            requesterId: actorId,
            addresseeId: post.authorId,
          },
        ],
      },
      select: { id: true },
    });

    return Boolean(friendship);
  }

  private async assertCanManagePost(
    post: Pick<ReadablePost, 'authorId' | 'groupId' | 'visibility'>,
    actorId: string,
  ): Promise<void> {
    if (post.authorId === actorId) {
      return;
    }

    if (!post.groupId) {
      throw new ForbiddenException('You can modify only your own posts.');
    }

    const canManage = await this.hasGroupManagementRole(post.groupId, actorId);
    if (!canManage) {
      throw new ForbiddenException(
        'Only the author or group owner/admin/moderator can modify this post.',
      );
    }
  }

  private async assertGroupMembership(groupId: string, actorId: string): Promise<void> {
    const [group, membership] = await Promise.all([
      this.prisma.communityGroup.findUnique({
        where: { id: groupId },
        select: {
          id: true,
          isActive: true,
        },
      }),
      this.prisma.communityGroupMember.findUnique({
        where: {
          groupId_userId: {
            groupId,
            userId: actorId,
          },
        },
        select: { id: true },
      }),
    ]);

    if (!group || !group.isActive) {
      throw new NotFoundException('Group not found or inactive.');
    }

    if (!membership) {
      throw new ForbiddenException('You must be a group member for this action.');
    }
  }

  private async notifyPostMentions(input: {
    actorId: string;
    post: Pick<ReadablePost, 'id' | 'authorId' | 'groupId' | 'visibility'>;
    content: string;
    previousMentions: string[];
  }) {
    const mentionSlugs = extractMentionSlugs(input.content);
    if (mentionSlugs.length === 0) {
      return;
    }

    const previousSet = new Set(input.previousMentions.map((slug) => slug.toLowerCase()));
    const newMentionSlugs = mentionSlugs.filter((slug) => !previousSet.has(slug));
    if (newMentionSlugs.length === 0) {
      return;
    }

    const mentionedUsers = await this.prisma.user.findMany({
      where: {
        slug: {
          in: newMentionSlugs,
        },
      },
      select: {
        id: true,
        slug: true,
      },
    });

    const actor = await this.prisma.user.findUnique({
      where: { id: input.actorId },
      select: {
        slug: true,
        profile: {
          select: {
            name: true,
          },
        },
      },
    });
    const actorLabel = actor?.profile?.name?.trim() || actor?.slug || 'Someone';

    const notifications: Array<{
      userId: string;
      title: string;
      body: string;
      type: NotificationType;
      data: Record<string, unknown>;
    }> = [];

    for (const mentionedUser of mentionedUsers) {
      if (mentionedUser.id === input.actorId || mentionedUser.id === input.post.authorId) {
        continue;
      }

      const canRead = await this.canReadPost(input.post, mentionedUser.id);
      if (!canRead) {
        continue;
      }

      notifications.push({
        userId: mentionedUser.id,
        title: 'Mentioned in a post',
        body: `${actorLabel} mentioned you in a post.`,
        type: NotificationType.COMMUNITY,
        data: {
          postId: input.post.id,
          actorId: input.actorId,
          actorSlug: actor?.slug ?? null,
          mentionedSlug: mentionedUser.slug,
        },
      });
    }

    if (notifications.length > 0) {
      await this.notificationService.createMany(notifications);
    }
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
