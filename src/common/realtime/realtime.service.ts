import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

@Injectable()
export class RealtimeService {
  private server: Server | null = null;

  bindServer(server: Server) {
    this.server = server;
  }

  emitToUser(userId: string, event: string, payload: unknown) {
    this.server?.to(this.userRoom(userId)).emit(event, payload);
  }

  emitToUsers(userIds: string[], event: string, payload: unknown) {
    const uniqueUserIds = Array.from(new Set(userIds.filter((id) => id.trim().length > 0)));
    for (const userId of uniqueUserIds) {
      this.emitToUser(userId, event, payload);
    }
  }

  emitToConversation(conversationId: string, event: string, payload: unknown) {
    this.server?.to(this.conversationRoom(conversationId)).emit(event, payload);
  }

  emitToRequest(requestId: string, event: string, payload: unknown) {
    this.server?.to(this.requestRoom(requestId)).emit(event, payload);
  }

  userRoom(userId: string): string {
    return `user:${userId}`;
  }

  conversationRoom(conversationId: string): string {
    return `conversation:${conversationId}`;
  }

  requestRoom(requestId: string): string {
    return `request:${requestId}`;
  }
}
