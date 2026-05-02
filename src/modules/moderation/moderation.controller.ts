import {
  ModerationActionType,
  ModerationFlagStatus,
  ModerationTargetType,
  UserRole,
} from '@prisma/client';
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
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { AssignFlagDto } from './dto/assign-flag.dto';
import { CreateModerationFlagDto } from './dto/create-moderation-flag.dto';
import { ResolveFlagDto } from './dto/resolve-flag.dto';
import { ScanContentDto } from './dto/scan-content.dto';
import { TakeModerationActionDto } from './dto/take-moderation-action.dto';
import { ModerationService } from './moderation.service';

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

@ApiTags('Moderation')
@Controller('moderation')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN_SYSTEM,
  UserRole.ADMIN_BF,
  UserRole.VOLUNTEER_MOD,
)
export class ModerationController {
  constructor(private readonly moderationService: ModerationService) {}

  @Post('scan')
  scan(
    @CurrentUser() actor: AuthUser,
    @Body() dto: ScanContentDto,
  ) {
    return this.moderationService.scanContent(actor, dto);
  }

  @Post('flags')
  createFlag(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateModerationFlagDto,
  ) {
    return this.moderationService.createManualFlag(actor, dto);
  }

  @Get('flags')
  listFlags(
    @CurrentUser() actor: AuthUser,
    @Query('status') status?: string,
    @Query('targetType') targetType?: string,
    @Query('assignedToMe') assignedToMe = 'false',
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedStatus: ModerationFlagStatus | undefined;
    let parsedTargetType: ModerationTargetType | undefined;

    if (status) {
      if (!(Object.values(ModerationFlagStatus) as string[]).includes(status)) {
        throw new BadRequestException('Invalid moderation flag status filter.');
      }
      parsedStatus = status as ModerationFlagStatus;
    }

    if (targetType) {
      if (!(Object.values(ModerationTargetType) as string[]).includes(targetType)) {
        throw new BadRequestException('Invalid moderation targetType filter.');
      }
      parsedTargetType = targetType as ModerationTargetType;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.moderationService.listFlags(actor, {
      status: parsedStatus,
      targetType: parsedTargetType,
      assignedToMe: assignedToMe === 'true',
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get('flags/:id')
  getFlagById(@Param('id') id: string) {
    return this.moderationService.getFlagById(id);
  }

  @Patch('flags/:id/assign')
  assignFlag(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: AssignFlagDto,
  ) {
    return this.moderationService.assignFlag(id, actor, dto.assigneeId);
  }

  @Patch('flags/:id/resolve')
  resolveFlag(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResolveFlagDto,
  ) {
    return this.moderationService.resolveFlag(id, actor, dto.status, dto.note);
  }

  @Post('actions')
  takeAction(
    @CurrentUser() actor: AuthUser,
    @Body() dto: TakeModerationActionDto,
  ) {
    return this.moderationService.takeAction(actor, dto);
  }

  @Get('actions')
  listActions(
    @Query('targetType') targetType?: string,
    @Query('actionType') actionType?: string,
    @Query('targetId') targetId?: string,
    @Query('performedById') performedById?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedTargetType: ModerationTargetType | undefined;
    let parsedActionType: ModerationActionType | undefined;

    if (targetType) {
      if (!(Object.values(ModerationTargetType) as string[]).includes(targetType)) {
        throw new BadRequestException('Invalid moderation targetType filter.');
      }
      parsedTargetType = targetType as ModerationTargetType;
    }

    if (actionType) {
      if (!(Object.values(ModerationActionType) as string[]).includes(actionType)) {
        throw new BadRequestException('Invalid moderation actionType filter.');
      }
      parsedActionType = actionType as ModerationActionType;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.moderationService.listActions({
      targetType: parsedTargetType,
      actionType: parsedActionType,
      targetId,
      performedById,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get('actions/:id')
  getActionById(@Param('id') id: string) {
    return this.moderationService.getActionById(id);
  }
}
