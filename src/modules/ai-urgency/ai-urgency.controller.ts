import { UserRole } from '@prisma/client';
import {
  Body,
  Controller,
  Get,
  Param,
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
import { AiUrgencyService } from './ai-urgency.service';
import { PreviewUrgencyDto } from './dto/preview-urgency.dto';

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

@ApiTags('AI Urgency')
@Controller('ai-urgency')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AiUrgencyController {
  constructor(private readonly aiUrgencyService: AiUrgencyService) {}

  @Post('requests/:requestId/score')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
    UserRole.DONOR,
  )
  scoreRequest(
    @CurrentUser() actor: AuthUser,
    @Param('requestId') requestId: string,
  ) {
    return this.aiUrgencyService.scoreAndPersist(requestId, actor);
  }

  @Get('requests/:requestId/logs')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
    UserRole.BRANCH_VOLUNTEER,
    UserRole.DONOR,
  )
  logs(
    @CurrentUser() actor: AuthUser,
    @Param('requestId') requestId: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const safePage = parsePositiveInt(page, 1);
    const safeLimit = Math.min(parsePositiveInt(limit, 20), 100);

    return this.aiUrgencyService.listLogs(requestId, actor, safePage, safeLimit);
  }

  @Post('preview')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
    UserRole.BRANCH_VOLUNTEER,
    UserRole.DONOR,
  )
  preview(
    @CurrentUser() actor: AuthUser,
    @Body() dto: PreviewUrgencyDto,
  ) {
    return this.aiUrgencyService.preview(dto, actor);
  }
}
