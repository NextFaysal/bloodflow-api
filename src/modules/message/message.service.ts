import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  MessageEvent,
  NotFoundException,
} from '@nestjs/common';
import { MessageType, Prisma } from '@prisma/client';
import { EventEmitter } from 'events';
import { Observable, fromEvent, map } from 'rxjs';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateMessageDto } from './dto/create-message.dto';

const messageInclude = {
  sender: {
    select: {
      id: true,
      slug: true,
      profile: {
        select: {
          name: true,
          profileImage: true,
        },
      },
    },
  },
  replyTo: {
    select: {
      id: true,
      senderId: true,
      type: true,
      content: true,
      createdAt: true,
    },
  },
} satisfies Prisma.MessageInclude;

type MessageWithRelations = Prisma.MessageGetPayload<{
  include: typeof messageInclude;
}>;

@Injectable()
export class MessageService {
  private readonly emitter = new EventEmitter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtimeService: RealtimeService,
  ) {}

  async create(actorId: string, dto: CreateMessageDto): Promise<MessageWithRelations> {
    await this.assertConversationMembership(dto.conversationId, actorId);

    const type = dto.type ?? MessageType.TEXT;
    const content = dto.content.trim();
    if (content.length === 0) {
      throw new BadRequestException('Message content cannot be empty.');
    }

    if (dto.replyToId) {
      const replyTo = await this.prisma.message.findUnique({
        where: { id: dto.replyToId },
        select: { id: true, conversationId: true },
      });

      if (!replyTo || replyTo.conversationId !== dto.conversationId) {
        throw new BadRequestException('replyToId must reference a message in the same conversation.');
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: {
          conversationId: dto.conversationId,
          senderId: actorId,
          type,
          content,
          attachments: dto.attachments as Prisma.InputJsonValue | undefined,
          replyToId: dto.replyToId,
        },
        include: messageInclude,
      });

      await tx.conversation.update({
        where: { id: dto.conversationId },
        data: {
          lastMessageAt: message.createdAt,
        },
      });

      await tx.conversationParticipant.update({
        where: {
          conversationId_userId: {
            conversationId: dto.conversationId,
            userId: actorId,
          },
        },
        data: {
          lastReadAt: message.createdAt,
          isArchived: false,
        },
      });

      const participants = await tx.conversationParticipant.findMany({
        where: {
          conversationId: dto.conversationId,
        },
        select: {
          userId: true,
        },
      });

      return {
        message,
        participantUserIds: participants.map((participant) => participant.userId),
      };
    });

    this.realtimeService.emitToConversation(
      dto.conversationId,
      'message.created',
      created.message,
    );
    this.realtimeService.emitToUsers(
      created.participantUserIds,
      'message.created',
      {
        conversationId: dto.conversationId,
        message: created.message,
      },
    );

    this.emitter.emit(this.conversationEvent(dto.conversationId), {
      event: 'message.created',
      data: created.message,
    });

    return created.message;
  }

  async list(
    actorId: string,
    conversationId: string,
    beforeId?: string,
    limit = 20,
  ) {
    await this.assertConversationMembership(conversationId, actorId);

    let beforeCreatedAt: Date | undefined;
    if (beforeId) {
      const before = await this.prisma.message.findUnique({
        where: { id: beforeId },
        select: { id: true, conversationId: true, createdAt: true },
      });

      if (!before || before.conversationId !== conversationId) {
        throw new NotFoundException('beforeId message not found in this conversation.');
      }

      beforeCreatedAt = before.createdAt;
    }

    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        createdAt: beforeCreatedAt
          ? {
              lt: beforeCreatedAt,
            }
          : undefined,
      },
      take: limit,
      orderBy: [{ createdAt: 'desc' }],
      include: messageInclude,
    });

    return {
      data: [...rows].reverse(),
      meta: {
        limit,
        hasMore: rows.length === limit,
      },
    };
  }

  async markRead(actorId: string, conversationId: string) {
    await this.assertConversationMembership(conversationId, actorId);

    return this.prisma.conversationParticipant.update({
      where: {
        conversationId_userId: {
          conversationId,
          userId: actorId,
        },
      },
      data: {
        lastReadAt: new Date(),
      },
    });
  }

  async stream(
    actorId: string,
    conversationId: string,
  ): Promise<Observable<MessageEvent>> {
    await this.assertConversationMembership(conversationId, actorId);

    return fromEvent<{
      event: string;
      data: MessageWithRelations;
    }>(this.emitter, this.conversationEvent(conversationId)).pipe(
      map((payload) => ({
        type: payload.event,
        data: payload.data,
      })),
    );
  }

  private conversationEvent(conversationId: string): string {
    return `conversation:${conversationId}:message`;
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
      where: {
        id: conversationId,
      },
      select: {
        id: true,
      },
    });

    if (!exists) {
      throw new NotFoundException('Conversation not found.');
    }

    throw new ForbiddenException('You are not a participant of this conversation.');
  }
}
