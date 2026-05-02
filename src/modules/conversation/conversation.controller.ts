import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { ConversationService } from './conversation.service';
import { CreateDirectConversationDto } from './dto/create-direct-conversation.dto';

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

@ApiTags('Conversations')
@Controller('conversations')
@UseGuards(JwtAuthGuard)
export class ConversationController {
  constructor(private readonly conversationService: ConversationService) {}

  @Post('direct')
  createDirect(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateDirectConversationDto,
  ) {
    return this.conversationService.createDirect(actor.sub, dto.targetUserId);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('includeArchived') includeArchived = 'false',
  ) {
    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.conversationService.listForUser(
      actor.sub,
      safePage,
      safeLimit,
      includeArchived === 'true',
    );
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.conversationService.getById(id, actor.sub);
  }

  @Patch(':id/archive')
  archive(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.conversationService.archiveForUser(id, actor.sub, true);
  }

  @Patch(':id/unarchive')
  unarchive(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.conversationService.archiveForUser(id, actor.sub, false);
  }
}
