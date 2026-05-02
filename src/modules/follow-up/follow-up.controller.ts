import { FollowUpStatus } from '@prisma/client';
import {
  BadRequestException,
  Body,
  Controller,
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
import { CreateFollowUpDto } from './dto/create-follow-up.dto';
import { RespondFollowUpDto } from './dto/respond-follow-up.dto';
import { FollowUpService } from './follow-up.service';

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

@ApiTags('Follow Ups')
@Controller('follow-ups')
@UseGuards(JwtAuthGuard)
export class FollowUpController {
  constructor(private readonly followUpService: FollowUpService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateFollowUpDto,
  ) {
    return this.followUpService.create(actor, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('mine') mine = 'true',
    @Query('status') status?: string,
    @Query('requestId') requestId?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedStatus: FollowUpStatus | undefined;

    if (status) {
      if (!(Object.values(FollowUpStatus) as string[]).includes(status)) {
        throw new BadRequestException(
          "status must be one of: 'PENDING', 'RESPONDED', 'MISSED'.",
        );
      }
      parsedStatus = status as FollowUpStatus;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.followUpService.list(actor, {
      mine: mine === 'true',
      status: parsedStatus,
      requestId,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.followUpService.getById(id, actor);
  }

  @Patch(':id/respond')
  respond(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: RespondFollowUpDto,
  ) {
    return this.followUpService.respond(id, actor, dto);
  }

  @Patch(':id/miss')
  markMissed(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.followUpService.markMissed(id, actor);
  }
}
