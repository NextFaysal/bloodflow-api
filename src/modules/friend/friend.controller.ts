import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { BlockUserDto } from './dto/block-user.dto';
import {
  FriendResponseAction,
  RespondFriendRequestDto,
} from './dto/respond-friend-request.dto';
import { SendFriendRequestDto } from './dto/send-friend-request.dto';
import { FriendService } from './friend.service';

type FriendListType =
  | 'all'
  | 'incoming'
  | 'outgoing'
  | 'accepted'
  | 'blocked';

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

@ApiTags('Friends')
@Controller('friends')
@UseGuards(JwtAuthGuard)
export class FriendController {
  constructor(private readonly friendService: FriendService) {}

  @Post('request')
  sendRequest(
    @CurrentUser() actor: AuthUser,
    @Body() dto: SendFriendRequestDto,
  ) {
    return this.friendService.sendRequest(actor.sub, dto.targetUserId);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('type') type: FriendListType = 'all',
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const allowedTypes: FriendListType[] = [
      'all',
      'incoming',
      'outgoing',
      'accepted',
      'blocked',
    ];

    if (!allowedTypes.includes(type)) {
      throw new BadRequestException(
        "type must be one of: 'all', 'incoming', 'outgoing', 'accepted', 'blocked'.",
      );
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.friendService.listForUser(actor.sub, type, safePage, safeLimit);
  }

  @Patch(':id/respond')
  respond(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: RespondFriendRequestDto,
  ) {
    if (
      dto.action !== FriendResponseAction.ACCEPT &&
      dto.action !== FriendResponseAction.DECLINE
    ) {
      throw new BadRequestException("action must be 'ACCEPT' or 'DECLINE'.");
    }

    return this.friendService.respondToRequest(id, actor.sub, dto.action);
  }

  @Patch(':id/cancel')
  cancel(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.friendService.cancelRequest(id, actor.sub);
  }

  @Delete(':id')
  remove(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.friendService.removeFriend(id, actor.sub);
  }

  @Post('block')
  block(
    @CurrentUser() actor: AuthUser,
    @Body() dto: BlockUserDto,
  ) {
    return this.friendService.blockUser(actor.sub, dto.targetUserId);
  }

  @Post('unblock')
  unblock(
    @CurrentUser() actor: AuthUser,
    @Body() dto: BlockUserDto,
  ) {
    return this.friendService.unblockUser(actor.sub, dto.targetUserId);
  }
}
