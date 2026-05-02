import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConversationType, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

const participantSelect = {
  id: true,
  userId: true,
  joinedAt: true,
  lastReadAt: true,
  isMuted: true,
  isArchived: true,
  user: {
    select: {
      id: true,
      slug: true,
      blood: true,
      profile: {
        select: {
          name: true,
          profileImage: true,
        },
      },
    },
  },
} satisfies Prisma.ConversationParticipantSelect;

const conversationInclude = {
  createdBy: {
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
  participants: {
    select: participantSelect,
  },
  messages: {
    orderBy: {
      createdAt: 'desc',
    },
    take: 1,
    select: {
      id: true,
      conversationId: true,
      senderId: true,
      type: true,
      content: true,
      createdAt: true,
      sender: {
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
  },
} satisfies Prisma.ConversationInclude;

@Injectable()
export class ConversationService {
  constructor(private readonly prisma: PrismaService) {}

  async createDirect(
    actorId: string,
    targetUserId: string,
    options?: { skipTargetPreference?: boolean },
  ) {
    if (actorId === targetUserId) {
      throw new BadRequestException('You cannot create a direct conversation with yourself.');
    }

    const directKey = this.buildDirectKey(actorId, targetUserId);

    const existing = await this.prisma.conversation.findUnique({
      where: { directKey },
      include: conversationInclude,
    });

    if (existing) {
      await this.prisma.conversationParticipant.updateMany({
        where: {
          conversationId: existing.id,
          userId: actorId,
        },
        data: {
          isArchived: false,
        },
      });

      return this.getById(existing.id, actorId);
    }

    if (!options?.skipTargetPreference) {
      await this.assertUserCanReceiveDirectMessage(targetUserId);
    } else {
      await this.assertUserCanBeReached(targetUserId);
    }

    let created: { id: string };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const conversation = await tx.conversation.create({
          data: {
            type: ConversationType.DIRECT,
            directKey,
            createdById: actorId,
          },
        });

        await tx.conversationParticipant.createMany({
          data: [
            {
              conversationId: conversation.id,
              userId: actorId,
            },
            {
              conversationId: conversation.id,
              userId: targetUserId,
            },
          ],
        });

        return conversation;
      });
    } catch (error) {
      // Two parallel requests can race on the unique directKey.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.prisma.conversation.findUnique({
          where: { directKey },
          select: { id: true },
        });

        if (raced) {
          await this.prisma.conversationParticipant.updateMany({
            where: {
              conversationId: raced.id,
              userId: actorId,
            },
            data: {
              isArchived: false,
            },
          });

          return this.getById(raced.id, actorId);
        }
      }

      throw error;
    }

    return this.prisma.conversation.findUniqueOrThrow({
      where: { id: created.id },
      include: conversationInclude,
    });
  }

  async listForUser(
    actorId: string,
    page = 1,
    limit = 20,
    includeArchived = false,
  ) {
    const skip = (page - 1) * limit;

    const where: Prisma.ConversationWhereInput = {
      participants: {
        some: {
          userId: actorId,
          isArchived: includeArchived ? undefined : false,
        },
      },
    };

    const [data, total] = await Promise.all([
      this.prisma.conversation.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
        include: conversationInclude,
      }),
      this.prisma.conversation.count({ where }),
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

  async getById(conversationId: string, actorId: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: {
        id: conversationId,
        participants: {
          some: {
            userId: actorId,
          },
        },
      },
      include: conversationInclude,
    });

    if (conversation) {
      return conversation;
    }

    const exists = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true },
    });

    if (!exists) {
      throw new NotFoundException('Conversation not found.');
    }

    throw new ForbiddenException('You do not have access to this conversation.');
  }

  async archiveForUser(conversationId: string, actorId: string, archive: boolean) {
    await this.assertConversationMembership(conversationId, actorId);

    return this.prisma.conversationParticipant.update({
      where: {
        conversationId_userId: {
          conversationId,
          userId: actorId,
        },
      },
      data: {
        isArchived: archive,
      },
    });
  }

  private buildDirectKey(firstUserId: string, secondUserId: string): string {
    return [firstUserId, secondUserId].sort().join(':');
  }

  private async assertUserCanReceiveDirectMessage(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        isBanned: true,
        profile: {
          select: {
            allowDirectMessages: true,
          },
        },
      },
    });

    if (!user || !user.isActive || user.isBanned) {
      throw new NotFoundException('Target user not found.');
    }

    if (user.profile?.allowDirectMessages === false) {
      throw new ForbiddenException(
        'This user is not accepting direct messages right now.',
      );
    }
  }

  private async assertUserCanBeReached(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        isBanned: true,
      },
    });

    if (!user || !user.isActive || user.isBanned) {
      throw new NotFoundException('Target user not found.');
    }
  }

  private async assertConversationMembership(conversationId: string, actorId: string) {
    const membership = await this.prisma.conversationParticipant.findUnique({
      where: {
        conversationId_userId: {
          conversationId,
          userId: actorId,
        },
      },
      select: {
        id: true,
      },
    });

    if (membership) {
      return;
    }

    const exists = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true },
    });

    if (!exists) {
      throw new NotFoundException('Conversation not found.');
    }

    throw new ForbiddenException('You are not a participant of this conversation.');
  }
}
