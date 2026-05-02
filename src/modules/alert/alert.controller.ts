import { UserRole } from '@prisma/client';
import {
  BadRequestException,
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
import { AlertService } from './alert.service';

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

@ApiTags('Alerts')
@Controller('alerts')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AlertController {
  constructor(private readonly alertService: AlertService) {}

  @Post('requests/:requestId/dispatch')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
    UserRole.DONOR,
  )
  dispatchForRequest(
    @CurrentUser() actor: AuthUser,
    @Param('requestId') requestId: string,
    @Query('force') force = 'false',
    @Query('tier') tier = 'tier1',
  ) {
    const parsedTier =
      tier === '1' || tier === 'tier1'
        ? 'tier1'
        : tier === '2' || tier === 'tier2'
          ? 'tier2'
          : null;

    if (!parsedTier) {
      throw new BadRequestException(
        "tier must be one of: 'tier1', 'tier2', '1', '2'.",
      );
    }

    return this.alertService.dispatchForRequest(requestId, actor, {
      force: force === 'true',
      tier: parsedTier,
    });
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
  listLogs(
    @CurrentUser() actor: AuthUser,
    @Param('requestId') requestId: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const safePage = parsePositiveInt(page, 1);
    const safeLimit = Math.min(parsePositiveInt(limit, 20), 100);

    return this.alertService.listLogs(requestId, actor, safePage, safeLimit);
  }
}
