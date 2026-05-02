import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PostService } from '../post/post.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';

type ListCommentsOptions = {
  postId: string;
  parentId?: string;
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

const commentInclude = {
  author: {
    select: userPreviewSelect,
  },
  parent: {
    select: {
      id: true,
      authorId: true,
      content: true,
      isDeleted: true,
      createdAt: true,
    },
  },
  _count: {
    select: {
      replies: true,
    },
  },
} satisfies Prisma.CommentInclude;

@Injectable()
export class CommentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postService: PostService,
  ) {}

  async create(actorId: string, dto: CreateCommentDto) {
    const post = await this.postService.findReadablePostOrThrow(dto.postId, actorId);
    if (!post.commentsEnabled) {
      throw new BadRequestException('Comments are disabled for this post.');
    }

    const content = dto.content.trim();
    if (content.length === 0) {
      throw new BadRequestException('Comment content cannot be empty.');
    }

    if (dto.parentId) {
      const parent = await this.prisma.comment.findUnique({
        where: { id: dto.parentId },
        select: {
          id: true,
          postId: true,
          isDeleted: true,
        },
      });

      if (!parent || parent.postId !== dto.postId || parent.isDeleted) {
        throw new BadRequestException(
          'parentId must reference a valid comment in the same post.',
        );
      }
    }

    return this.prisma.comment.create({
      data: {
        postId: dto.postId,
        authorId: actorId,
        parentId: dto.parentId,
        content,
      },
      include: commentInclude,
    });
  }

  async list(actorId: string, options: ListCommentsOptions) {
    await this.postService.findReadablePostOrThrow(options.postId, actorId);

    if (options.parentId) {
      const parent = await this.prisma.comment.findUnique({
        where: { id: options.parentId },
        select: {
          id: true,
          postId: true,
          isDeleted: true,
        },
      });

      if (!parent || parent.postId !== options.postId || parent.isDeleted) {
        throw new NotFoundException('Parent comment not found for this post.');
      }
    }

    const skip = (options.page - 1) * options.limit;
    const where: Prisma.CommentWhereInput = {
      postId: options.postId,
      parentId: options.parentId ?? null,
      isDeleted: false,
    };

    const [data, total] = await Promise.all([
      this.prisma.comment.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'asc' }],
        include: commentInclude,
      }),
      this.prisma.comment.count({ where }),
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

  async update(commentId: string, actorId: string, dto: UpdateCommentDto) {
    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
      select: {
        id: true,
        postId: true,
        authorId: true,
        isDeleted: true,
      },
    });

    if (!comment || comment.isDeleted) {
      throw new NotFoundException('Comment not found.');
    }

    await this.postService.findReadablePostOrThrow(comment.postId, actorId);

    if (comment.authorId !== actorId) {
      throw new ForbiddenException('Only the comment author can edit this comment.');
    }

    const content = dto.content.trim();
    if (content.length === 0) {
      throw new BadRequestException('Comment content cannot be empty.');
    }

    return this.prisma.comment.update({
      where: { id: commentId },
      data: {
        content,
        isEdited: true,
        editedAt: new Date(),
      },
      include: commentInclude,
    });
  }

  async remove(commentId: string, actorId: string) {
    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
      select: {
        id: true,
        postId: true,
        authorId: true,
        isDeleted: true,
        post: {
          select: {
            authorId: true,
            groupId: true,
          },
        },
      },
    });

    if (!comment || comment.isDeleted) {
      throw new NotFoundException('Comment not found.');
    }

    const isCommentAuthor = comment.authorId === actorId;
    const isPostAuthor = comment.post.authorId === actorId;
    const isGroupModerator = comment.post.groupId
      ? await this.postService.hasGroupManagementRole(comment.post.groupId, actorId)
      : false;

    if (!isCommentAuthor && !isPostAuthor && !isGroupModerator) {
      throw new ForbiddenException(
        'Only comment author, post author, or group owner/admin/moderator can delete this comment.',
      );
    }

    await this.prisma.comment.update({
      where: { id: commentId },
      data: {
        content: '[deleted]',
        isDeleted: true,
        deletedAt: new Date(),
      },
    });

    return { id: commentId, deleted: true };
  }
}
