import {
  BadRequestException,
  Body,
  Controller,
  Get,
  MessageEvent,
  Patch,
  Post,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateMessageDto } from './dto/create-message.dto';
import { MarkReadDto } from './dto/mark-read.dto';
import { MessageService } from './message.service';

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

@ApiTags('Messages')
@Controller('messages')
@UseGuards(JwtAuthGuard)
export class MessageController {
  constructor(private readonly messageService: MessageService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateMessageDto,
  ) {
    return this.messageService.create(actor.sub, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('conversationId') conversationId?: string,
    @Query('beforeId') beforeId?: string,
    @Query('limit') limit = '20',
  ) {
    if (!conversationId) {
      throw new BadRequestException('conversationId query is required.');
    }

    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);
    return this.messageService.list(actor.sub, conversationId, beforeId, safeLimit);
  }

  @Patch('read')
  markRead(
    @CurrentUser() actor: AuthUser,
    @Body() dto: MarkReadDto,
  ) {
    return this.messageService.markRead(actor.sub, dto.conversationId);
  }

  @Sse('stream')
  async stream(
    @CurrentUser() actor: AuthUser,
    @Query('conversationId') conversationId?: string,
  ): Promise<Observable<MessageEvent>> {
    if (!conversationId) {
      throw new BadRequestException('conversationId query is required.');
    }

    return this.messageService.stream(actor.sub, conversationId);
  }
}
