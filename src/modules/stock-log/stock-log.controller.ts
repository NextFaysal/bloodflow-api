import { BloodGroup, StockAction, UserRole } from '@prisma/client';
import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { StockLogService } from './stock-log.service';

type ListStockLogsQuery = {
  branchId?: string;
  bloodGroup?: string;
  action?: string;
  referenceId?: string;
  page?: string;
  limit?: string;
};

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

@ApiTags('Stock Logs')
@Controller('stock-logs')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StockLogController {
  constructor(private readonly stockLogService: StockLogService) {}

  @Get()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
    UserRole.BRANCH_VOLUNTEER,
  )
  list(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListStockLogsQuery,
  ) {
    const page = parsePositiveInt(query.page, 1);
    const limit = Math.min(parsePositiveInt(query.limit, 20), 100);

    if (
      query.bloodGroup &&
      !(Object.values(BloodGroup) as string[]).includes(query.bloodGroup)
    ) {
      throw new BadRequestException('Invalid bloodGroup query value.');
    }

    if (query.action && !(Object.values(StockAction) as string[]).includes(query.action)) {
      throw new BadRequestException('Invalid action query value.');
    }

    return this.stockLogService.list(actor, {
      branchId: query.branchId,
      bloodGroup: query.bloodGroup as BloodGroup | undefined,
      action: query.action as StockAction | undefined,
      referenceId: query.referenceId,
      page,
      limit,
    });
  }

  @Get(':id')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
    UserRole.BRANCH_VOLUNTEER,
  )
  findById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.stockLogService.findById(id, actor);
  }
}
