import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ModerationActionType,
  ModerationFlagSource,
  ModerationFlagStatus,
  ModerationTargetType,
  NotificationType,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateModerationFlagDto } from './dto/create-moderation-flag.dto';
import { ResolveModerationFlagStatus } from './dto/resolve-flag.dto';
import { ScanContentDto } from './dto/scan-content.dto';
import { TakeModerationActionDto } from './dto/take-moderation-action.dto';

type ListFlagsOptions = {
  status?: ModerationFlagStatus;
  targetType?: ModerationTargetType;
  assignedToMe: boolean;
  page: number;
  limit: number;
};

type ListActionsOptions = {
  targetType?: ModerationTargetType;
  actionType?: ModerationActionType;
  targetId?: string;
  performedById?: string;
  page: number;
  limit: number;
};

type ScannableTarget = {
  id: string;
  content: string;
};

const RISK_TERMS = [
  'kill',
  'murder',
  'hate',
  'terror',
  'bomb',
  'suicide',
  'rape',
  'porn',
  'scam',
  'fraud',
  'attack',
  'abuse',
] as const;

const userPreviewSelect = {
  id: true,
  slug: true,
  role: true,
  profile: {
    select: {
      name: true,
      profileImage: true,
      division: true,
      district: true,
    },
  },
} satisfies Prisma.UserSelect;

const flagInclude = {
  reportedBy: {
    select: userPreviewSelect,
  },
  assignedTo: {
    select: userPreviewSelect,
  },
  actions: {
    take: 1,
    orderBy: [{ createdAt: 'desc' }],
    select: {
      id: true,
      actionType: true,
      reason: true,
      createdAt: true,
      performedBy: {
        select: userPreviewSelect,
      },
    },
  },
  _count: {
    select: {
      actions: true,
    },
  },
} satisfies Prisma.ModerationFlagInclude;

const actionInclude = {
  flag: {
    select: {
      id: true,
      targetType: true,
      targetId: true,
      status: true,
      createdAt: true,
    },
  },
  performedBy: {
    select: userPreviewSelect,
  },
} satisfies Prisma.ModerationActionInclude;

@Injectable()
export class ModerationService {
  constructor(private readonly prisma: PrismaService) {}

  async scanContent(actor: AuthUser, dto: ScanContentDto) {
    if (!this.isScannableTarget(dto.targetType)) {
      throw new BadRequestException(
        'scan supports only POST, COMMENT, and MESSAGE target types.',
      );
    }

    const target = await this.readScannableTargetOrThrow(dto.targetType, dto.targetId);
    const analysis = this.analyzeText(target.content);

    if (!analysis.flagged) {
      return {
        targetType: dto.targetType,
        targetId: dto.targetId,
        flagged: false,
        score: analysis.score,
        matches: analysis.matches,
        flag: null,
      };
    }

    const autoReason =
      analysis.matches.length > 0
        ? `Matched risky terms: ${analysis.matches.join(', ')}`
        : 'Potentially harmful content detected by automated scan.';

    const existing = await this.prisma.moderationFlag.findFirst({
      where: {
        targetType: dto.targetType,
        targetId: dto.targetId,
        status: {
          in: [ModerationFlagStatus.OPEN, ModerationFlagStatus.IN_REVIEW],
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      select: { id: true },
    });

    const flag = existing
      ? await this.prisma.moderationFlag.update({
          where: { id: existing.id },
          data: {
            source: ModerationFlagSource.SYSTEM_SCAN,
            reason: autoReason,
            confidence: analysis.score,
            reportedById: actor.sub,
          },
          include: flagInclude,
        })
      : await this.prisma.moderationFlag.create({
          data: {
            targetType: dto.targetType,
            targetId: dto.targetId,
            source: ModerationFlagSource.SYSTEM_SCAN,
            reason: autoReason,
            confidence: analysis.score,
            reportedById: actor.sub,
            status: ModerationFlagStatus.OPEN,
          },
          include: flagInclude,
        });

    return {
      targetType: dto.targetType,
      targetId: dto.targetId,
      flagged: true,
      score: analysis.score,
      matches: analysis.matches,
      flag,
    };
  }

  async createManualFlag(actor: AuthUser, dto: CreateModerationFlagDto) {
    await this.assertTargetExists(dto.targetType, dto.targetId);

    const existing = await this.prisma.moderationFlag.findFirst({
      where: {
        targetType: dto.targetType,
        targetId: dto.targetId,
        status: {
          in: [ModerationFlagStatus.OPEN, ModerationFlagStatus.IN_REVIEW],
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      select: { id: true },
    });

    if (existing) {
      return this.prisma.moderationFlag.update({
        where: { id: existing.id },
        data: {
          source: ModerationFlagSource.MANUAL_REVIEW,
          reason: dto.reason?.trim(),
          confidence: dto.confidence,
          reportedById: actor.sub,
        },
        include: flagInclude,
      });
    }

    try {
      return await this.prisma.moderationFlag.create({
        data: {
          targetType: dto.targetType,
          targetId: dto.targetId,
          source: ModerationFlagSource.MANUAL_REVIEW,
          reason: dto.reason?.trim(),
          confidence: dto.confidence,
          reportedById: actor.sub,
          status: ModerationFlagStatus.OPEN,
        },
        include: flagInclude,
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async listFlags(actor: AuthUser, options: ListFlagsOptions) {
    const skip = (options.page - 1) * options.limit;
    const where: Prisma.ModerationFlagWhereInput = {
      status: options.status,
      targetType: options.targetType,
      assignedToId: options.assignedToMe ? actor.sub : undefined,
    };

    const [data, total] = await Promise.all([
      this.prisma.moderationFlag.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'desc' }],
        include: flagInclude,
      }),
      this.prisma.moderationFlag.count({ where }),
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

  async getFlagById(id: string) {
    const flag = await this.prisma.moderationFlag.findUnique({
      where: { id },
      include: {
        reportedBy: {
          select: userPreviewSelect,
        },
        assignedTo: {
          select: userPreviewSelect,
        },
        actions: {
          orderBy: [{ createdAt: 'desc' }],
          include: {
            performedBy: {
              select: userPreviewSelect,
            },
          },
        },
      },
    });

    if (!flag) {
      throw new NotFoundException('Moderation flag not found.');
    }

    return flag;
  }

  async assignFlag(flagId: string, actor: AuthUser, assigneeId?: string) {
    const targetAssigneeId = assigneeId ?? actor.sub;
    const flag = await this.prisma.moderationFlag.findUnique({
      where: { id: flagId },
      select: { id: true, status: true },
    });

    if (!flag) {
      throw new NotFoundException('Moderation flag not found.');
    }

    if (
      flag.status === ModerationFlagStatus.RESOLVED ||
      flag.status === ModerationFlagStatus.DISMISSED
    ) {
      throw new BadRequestException('Resolved flags cannot be reassigned.');
    }

    if (targetAssigneeId !== actor.sub) {
      const assignee = await this.prisma.user.findUnique({
        where: { id: targetAssigneeId },
        select: { id: true, isActive: true, isBanned: true },
      });
      if (!assignee || !assignee.isActive || assignee.isBanned) {
        throw new NotFoundException('Assignee user not found.');
      }
    }

    return this.prisma.moderationFlag.update({
      where: { id: flagId },
      data: {
        assignedToId: targetAssigneeId,
        status:
          flag.status === ModerationFlagStatus.OPEN
            ? ModerationFlagStatus.IN_REVIEW
            : flag.status,
      },
      include: flagInclude,
    });
  }

  async resolveFlag(
    flagId: string,
    actor: AuthUser,
    status: ResolveModerationFlagStatus,
    note?: string,
  ) {
    const flag = await this.prisma.moderationFlag.findUnique({
      where: { id: flagId },
      select: {
        id: true,
        status: true,
        reason: true,
      },
    });

    if (!flag) {
      throw new NotFoundException('Moderation flag not found.');
    }

    if (
      flag.status === ModerationFlagStatus.RESOLVED ||
      flag.status === ModerationFlagStatus.DISMISSED
    ) {
      throw new BadRequestException('Flag is already resolved.');
    }

    const nextStatus =
      status === ResolveModerationFlagStatus.RESOLVED
        ? ModerationFlagStatus.RESOLVED
        : ModerationFlagStatus.DISMISSED;

    const mergedReason = note
      ? [flag.reason, `resolution note: ${note.trim()}`].filter(Boolean).join(' | ')
      : flag.reason;

    return this.prisma.moderationFlag.update({
      where: { id: flagId },
      data: {
        status: nextStatus,
        assignedToId: actor.sub,
        resolvedAt: new Date(),
        reason: mergedReason,
      },
      include: flagInclude,
    });
  }

  async takeAction(actor: AuthUser, dto: TakeModerationActionDto) {
    await this.assertTargetExists(dto.targetType, dto.targetId);
    this.assertActionMatchesTarget(dto.actionType, dto.targetType);

    if (this.isSensitiveAction(dto.actionType) && !this.isAdminRole(actor.role)) {
      throw new ForbiddenException('Only platform admins can perform this action.');
    }

    const actionId = await this.prisma.$transaction(async (tx) => {
      await this.applyAction(tx, dto);

      const action = await tx.moderationAction.create({
        data: {
          flagId: dto.flagId,
          targetType: dto.targetType,
          targetId: dto.targetId,
          actionType: dto.actionType,
          reason: dto.reason?.trim(),
          metadata: dto.metadata as Prisma.InputJsonValue | undefined,
          performedById: actor.sub,
        },
        select: { id: true },
      });

      if (dto.flagId) {
        await tx.moderationFlag.updateMany({
          where: {
            id: dto.flagId,
            targetType: dto.targetType,
            targetId: dto.targetId,
            status: {
              in: [ModerationFlagStatus.OPEN, ModerationFlagStatus.IN_REVIEW],
            },
          },
          data: {
            status: ModerationFlagStatus.RESOLVED,
            assignedToId: actor.sub,
            resolvedAt: new Date(),
          },
        });
      }

      return action.id;
    });

    return this.prisma.moderationAction.findUniqueOrThrow({
      where: { id: actionId },
      include: actionInclude,
    });
  }

  async listActions(options: ListActionsOptions) {
    const skip = (options.page - 1) * options.limit;
    const where: Prisma.ModerationActionWhereInput = {
      targetType: options.targetType,
      actionType: options.actionType,
      targetId: options.targetId,
      performedById: options.performedById,
    };

    const [data, total] = await Promise.all([
      this.prisma.moderationAction.findMany({
        where,
        skip,
        take: options.limit,
        orderBy: [{ createdAt: 'desc' }],
        include: actionInclude,
      }),
      this.prisma.moderationAction.count({ where }),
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

  async getActionById(id: string) {
    const action = await this.prisma.moderationAction.findUnique({
      where: { id },
      include: actionInclude,
    });

    if (!action) {
      throw new NotFoundException('Moderation action not found.');
    }

    return action;
  }

  private analyzeText(content: string) {
    const normalized = content.toLowerCase();
    const matches = RISK_TERMS.filter((term) => normalized.includes(term));
    const termScore = Math.min(1, matches.length * 0.2);
    const lengthBoost = normalized.length >= 1200 ? 0.1 : 0;
    const score = Math.min(1, Number((termScore + lengthBoost).toFixed(2)));

    return {
      matches,
      score,
      flagged: score >= 0.4,
    };
  }

  private isScannableTarget(targetType: ModerationTargetType): boolean {
    return (
      targetType === ModerationTargetType.POST ||
      targetType === ModerationTargetType.COMMENT ||
      targetType === ModerationTargetType.MESSAGE
    );
  }

  private async readScannableTargetOrThrow(
    targetType: ModerationTargetType,
    targetId: string,
  ): Promise<ScannableTarget> {
    if (targetType === ModerationTargetType.POST) {
      const post = await this.prisma.post.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          content: true,
          isArchived: true,
        },
      });

      if (!post || post.isArchived) {
        throw new NotFoundException('Post target not found.');
      }

      return post;
    }

    if (targetType === ModerationTargetType.COMMENT) {
      const comment = await this.prisma.comment.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          content: true,
          isDeleted: true,
        },
      });

      if (!comment || comment.isDeleted) {
        throw new NotFoundException('Comment target not found.');
      }

      return {
        id: comment.id,
        content: comment.content,
      };
    }

    if (targetType === ModerationTargetType.MESSAGE) {
      const message = await this.prisma.message.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          content: true,
          deletedAt: true,
        },
      });

      if (!message || message.deletedAt) {
        throw new NotFoundException('Message target not found.');
      }

      return {
        id: message.id,
        content: message.content,
      };
    }

    throw new BadRequestException('Unsupported target type for scan.');
  }

  private assertActionMatchesTarget(
    actionType: ModerationActionType,
    targetType: ModerationTargetType,
  ) {
    const allowed: Record<ModerationTargetType, ModerationActionType[]> = {
      [ModerationTargetType.POST]: [
        ModerationActionType.HIDE_POST,
        ModerationActionType.RESTORE_POST,
        ModerationActionType.LOCK_POST_COMMENTS,
        ModerationActionType.UNLOCK_POST_COMMENTS,
      ],
      [ModerationTargetType.COMMENT]: [
        ModerationActionType.HIDE_COMMENT,
        ModerationActionType.RESTORE_COMMENT,
      ],
      [ModerationTargetType.GROUP]: [
        ModerationActionType.DEACTIVATE_GROUP,
        ModerationActionType.ACTIVATE_GROUP,
      ],
      [ModerationTargetType.USER]: [
        ModerationActionType.WARN_USER,
        ModerationActionType.BAN_USER,
        ModerationActionType.UNBAN_USER,
      ],
      [ModerationTargetType.MESSAGE]: [],
    };

    if (!allowed[targetType].includes(actionType)) {
      throw new BadRequestException(
        `Action '${actionType}' is not allowed for targetType '${targetType}'.`,
      );
    }
  }

  private async applyAction(
    tx: Prisma.TransactionClient,
    dto: TakeModerationActionDto,
  ) {
    if (dto.actionType === ModerationActionType.HIDE_POST) {
      await tx.post.update({
        where: { id: dto.targetId },
        data: {
          isArchived: true,
          isPinned: false,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.RESTORE_POST) {
      await tx.post.update({
        where: { id: dto.targetId },
        data: {
          isArchived: false,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.LOCK_POST_COMMENTS) {
      await tx.post.update({
        where: { id: dto.targetId },
        data: {
          commentsEnabled: false,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.UNLOCK_POST_COMMENTS) {
      await tx.post.update({
        where: { id: dto.targetId },
        data: {
          commentsEnabled: true,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.HIDE_COMMENT) {
      await tx.comment.update({
        where: { id: dto.targetId },
        data: {
          isDeleted: true,
          deletedAt: new Date(),
          content: '[moderated]',
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.RESTORE_COMMENT) {
      await tx.comment.update({
        where: { id: dto.targetId },
        data: {
          isDeleted: false,
          deletedAt: null,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.DEACTIVATE_GROUP) {
      await tx.communityGroup.update({
        where: { id: dto.targetId },
        data: {
          isActive: false,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.ACTIVATE_GROUP) {
      await tx.communityGroup.update({
        where: { id: dto.targetId },
        data: {
          isActive: true,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.WARN_USER) {
      await tx.notification.create({
        data: {
          userId: dto.targetId,
          title: 'Community Warning',
          body:
            dto.reason?.trim() ??
            'A moderator issued a warning about recent community activity.',
          type: NotificationType.SYSTEM,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.BAN_USER) {
      await tx.user.update({
        where: { id: dto.targetId },
        data: {
          isBanned: true,
          isActive: false,
        },
      });

      await tx.notification.create({
        data: {
          userId: dto.targetId,
          title: 'Account Restricted',
          body:
            dto.reason?.trim() ??
            'Your account has been temporarily restricted by moderation team.',
          type: NotificationType.SYSTEM,
        },
      });
      return;
    }

    if (dto.actionType === ModerationActionType.UNBAN_USER) {
      await tx.user.update({
        where: { id: dto.targetId },
        data: {
          isBanned: false,
          isActive: true,
        },
      });

      await tx.notification.create({
        data: {
          userId: dto.targetId,
          title: 'Account Restored',
          body:
            dto.reason?.trim() ??
            'Your account access has been restored by moderation team.',
          type: NotificationType.SYSTEM,
        },
      });
      return;
    }
  }

  private async assertTargetExists(targetType: ModerationTargetType, targetId: string) {
    let exists = false;

    if (targetType === ModerationTargetType.POST) {
      const post = await this.prisma.post.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      exists = Boolean(post);
    } else if (targetType === ModerationTargetType.COMMENT) {
      const comment = await this.prisma.comment.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      exists = Boolean(comment);
    } else if (targetType === ModerationTargetType.GROUP) {
      const group = await this.prisma.communityGroup.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      exists = Boolean(group);
    } else if (targetType === ModerationTargetType.USER) {
      const user = await this.prisma.user.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      exists = Boolean(user);
    } else if (targetType === ModerationTargetType.MESSAGE) {
      const message = await this.prisma.message.findUnique({
        where: { id: targetId },
        select: { id: true },
      });
      exists = Boolean(message);
    }

    if (!exists) {
      throw new NotFoundException(`Target not found for type '${targetType}'.`);
    }
  }

  private isSensitiveAction(action: ModerationActionType): boolean {
    return (
      action === ModerationActionType.WARN_USER ||
      action === ModerationActionType.BAN_USER ||
      action === ModerationActionType.UNBAN_USER
    );
  }

  private isAdminRole(role: UserRole): boolean {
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
