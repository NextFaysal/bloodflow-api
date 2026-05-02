import { GroupVisibility } from '@prisma/client';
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
import { CreateGroupDto } from './dto/create-group.dto';
import { RequestGroupJoinDto } from './dto/request-group-join.dto';
import { ReviewGroupJoinRequestDto } from './dto/review-group-join-request.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { GroupService } from './group.service';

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

@ApiTags('Groups')
@Controller('groups')
@UseGuards(JwtAuthGuard)
export class GroupController {
  constructor(private readonly groupService: GroupService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateGroupDto,
  ) {
    return this.groupService.create(actor.sub, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('mine') mine = 'false',
    @Query('visibility') visibility?: string,
    @Query('q') q?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedVisibility: GroupVisibility | undefined;
    if (visibility) {
      if (!(Object.values(GroupVisibility) as string[]).includes(visibility)) {
        throw new BadRequestException(
          "visibility must be one of: 'PUBLIC', 'PRIVATE'.",
        );
      }
      parsedVisibility = visibility as GroupVisibility;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.groupService.list(actor.sub, {
      mine: mine === 'true',
      visibility: parsedVisibility,
      q,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.groupService.getById(id, actor.sub);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateGroupDto,
  ) {
    return this.groupService.update(id, actor.sub, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.groupService.remove(id, actor.sub);
  }

  @Post(':id/join')
  join(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: RequestGroupJoinDto,
  ) {
    return this.groupService.join(id, actor.sub, dto.note);
  }

  @Post(':id/leave')
  leave(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.groupService.leave(id, actor.sub);
  }

  @Delete(':id/requests/me')
  cancelMyRequest(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.groupService.cancelMyJoinRequest(id, actor.sub);
  }

  @Get(':id/requests')
  listPendingRequests(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);
    return this.groupService.listPendingRequests(id, actor.sub, safePage, safeLimit);
  }

  @Patch(':id/requests/:requestId')
  reviewRequest(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Param('requestId') requestId: string,
    @Body() dto: ReviewGroupJoinRequestDto,
  ) {
    return this.groupService.reviewJoinRequest(id, requestId, actor.sub, dto.action);
  }
}
