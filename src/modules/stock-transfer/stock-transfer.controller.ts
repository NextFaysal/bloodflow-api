import { TransferStatus, UserRole } from '@prisma/client';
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
import { CreateStockTransferDto } from './dto/create-stock-transfer.dto';
import { StockTransferService } from './stock-transfer.service';

type TransferDirection = 'all' | 'incoming' | 'outgoing';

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

@ApiTags('Stock Transfers')
@Controller('stock-transfers')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StockTransferController {
  constructor(private readonly stockTransferService: StockTransferService) {}

  @Post()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
  )
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateStockTransferDto,
  ) {
    return this.stockTransferService.create(dto, actor);
  }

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
    @Query('status') status?: string,
    @Query('branchId') branchId?: string,
    @Query('direction') direction: TransferDirection = 'all',
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    if (
      direction !== 'all' &&
      direction !== 'incoming' &&
      direction !== 'outgoing'
    ) {
      throw new BadRequestException(
        "direction must be one of: 'all', 'incoming', 'outgoing'.",
      );
    }

    if (status && !(Object.values(TransferStatus) as string[]).includes(status)) {
      throw new BadRequestException('Invalid transfer status filter.');
    }

    return this.stockTransferService.list(actor, {
      status: status as TransferStatus | undefined,
      branchId,
      direction,
      page: safePage,
      limit: safeLimit,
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
    return this.stockTransferService.findById(id, actor);
  }

  @Patch(':id/approve')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
  )
  approve(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.stockTransferService.approve(id, actor);
  }

  @Patch(':id/dispatch')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  dispatch(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.stockTransferService.dispatch(id, actor);
  }

  @Patch(':id/receive')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  receive(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.stockTransferService.receive(id, actor);
  }

  @Patch(':id/cancel')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
  )
  cancel(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.stockTransferService.cancel(id, actor);
  }
}
