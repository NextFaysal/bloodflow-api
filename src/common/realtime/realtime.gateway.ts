import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from './realtime.service';
import type { JwtPayload } from '../../modules/auth/types/jwt-payload.type';
import type { Server, Socket } from 'socket.io';

type JoinConversationPayload = {
  conversationId?: string;
};

type JoinRequestPayload = {
  requestId?: string;
};

type SocketWithUser = Socket & {
  data: {
    user?: JwtPayload;
  };
};

@Injectable()
@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: true,
    credentials: true,
  },
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly jwtSecret: string;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly realtimeService: RealtimeService,
  ) {
    const jwtSecret = this.configService.get<string>('JWT_ACCESS_SECRET');
    if (!jwtSecret) {
      throw new Error('JWT_ACCESS_SECRET is required for realtime gateway.');
    }
    this.jwtSecret = jwtSecret;
  }

  afterInit(server: Server) {
    this.realtimeService.bindServer(server);
    this.logger.log('Realtime gateway initialized at namespace /realtime.');
  }

  async handleConnection(client: Socket) {
    const socket = client as SocketWithUser;
    const token = this.extractToken(socket);

    if (!token) {
      socket.emit('session.error', { message: 'Missing auth token.' });
      socket.disconnect(true);
      return;
    }

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: this.jwtSecret,
      });

      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          isActive: true,
          isBanned: true,
        },
      });

      if (!user || !user.isActive || user.isBanned) {
        socket.emit('session.error', { message: 'Account is not eligible for realtime.' });
        socket.disconnect(true);
        return;
      }

      socket.data.user = payload;
      socket.join(this.realtimeService.userRoom(payload.sub));
      socket.emit('session.ready', { userId: payload.sub });
    } catch {
      socket.emit('session.error', { message: 'Invalid auth token.' });
      socket.disconnect(true);
    }
  }

  @SubscribeMessage('join.conversation')
  async joinConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinConversationPayload,
  ) {
    const socket = client as SocketWithUser;
    const userId = this.requireUserId(socket);
    if (!userId) {
      return {
        ok: false,
        reason: 'Realtime session is not authenticated.',
      };
    }
    const conversationId = payload?.conversationId?.trim();

    if (!conversationId) {
      return {
        ok: false,
        reason: 'conversationId is required.',
      };
    }

    const membership = await this.prisma.conversationParticipant.findUnique({
      where: {
        conversationId_userId: {
          conversationId,
          userId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      return {
        ok: false,
        reason: 'You are not a participant of this conversation.',
      };
    }

    const room = this.realtimeService.conversationRoom(conversationId);
    socket.join(room);

    return {
      ok: true,
      room,
    };
  }

  @SubscribeMessage('leave.conversation')
  async leaveConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinConversationPayload,
  ) {
    const socket = client as SocketWithUser;
    const conversationId = payload?.conversationId?.trim();

    if (!conversationId) {
      return {
        ok: false,
        reason: 'conversationId is required.',
      };
    }

    const room = this.realtimeService.conversationRoom(conversationId);
    socket.leave(room);

    return {
      ok: true,
      room,
    };
  }

  @SubscribeMessage('join.request')
  async joinRequest(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinRequestPayload,
  ) {
    const socket = client as SocketWithUser;
    const userId = this.requireUserId(socket);
    if (!userId) {
      return {
        ok: false,
        reason: 'Realtime session is not authenticated.',
      };
    }
    const requestId = payload?.requestId?.trim();

    if (!requestId) {
      return {
        ok: false,
        reason: 'requestId is required.',
      };
    }

    const canAccess = await this.prisma.bloodRequest.findFirst({
      where: {
        id: requestId,
        OR: [
          { creatorId: userId },
          {
            donors: {
              some: {
                donorId: userId,
              },
            },
          },
        ],
      },
      select: { id: true },
    });

    if (!canAccess) {
      return {
        ok: false,
        reason: 'You do not have access to this request room.',
      };
    }

    const room = this.realtimeService.requestRoom(requestId);
    socket.join(room);

    return {
      ok: true,
      room,
    };
  }

  @SubscribeMessage('leave.request')
  async leaveRequest(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinRequestPayload,
  ) {
    const socket = client as SocketWithUser;
    const requestId = payload?.requestId?.trim();

    if (!requestId) {
      return {
        ok: false,
        reason: 'requestId is required.',
      };
    }

    const room = this.realtimeService.requestRoom(requestId);
    socket.leave(room);

    return {
      ok: true,
      room,
    };
  }

  @SubscribeMessage('ping')
  ping() {
    return {
      ok: true,
      now: new Date().toISOString(),
    };
  }

  private requireUserId(client: SocketWithUser): string | null {
    const userId = client.data.user?.sub;
    if (!userId) {
      return null;
    }
    return userId;
  }

  private extractToken(client: Socket): string | null {
    const fromAuth = client.handshake.auth?.token;
    if (typeof fromAuth === 'string' && fromAuth.trim().length > 0) {
      return this.normalizeBearerToken(fromAuth.trim());
    }

    const fromHeader = client.handshake.headers.authorization;
    if (typeof fromHeader === 'string' && fromHeader.trim().length > 0) {
      return this.normalizeBearerToken(fromHeader.trim());
    }

    return null;
  }

  private normalizeBearerToken(value: string): string {
    if (value.toLowerCase().startsWith('bearer ')) {
      return value.slice(7).trim();
    }
    return value;
  }
}
