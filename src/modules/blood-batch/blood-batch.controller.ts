import { BatchStatus, BloodGroup, UserRole } from '@prisma/client';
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
import { BloodBatchService } from './blood-batch.service';
import { CreateBloodBatchDto } from './dto/create-blood-batch.dto';
import { DiscardBloodBatchDto } from './dto/discard-blood-batch.dto';
import { ExpireBloodBatchDto } from './dto/expire-blood-batch.dto';
import { UseBloodBatchDto } from './dto/use-blood-batch.dto';

type ListBatchesQuery = {
  inventoryId?: string;
  branchId?: string;
  bloodGroup?: string;
  status?: string;
  expiringInDays?: string;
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

@ApiTags('Blood Batches')
@Controller('batches')
@UseGuards(JwtAuthGuard, RolesGuard)
export class BloodBatchController {
  constructor(private readonly bloodBatchService: BloodBatchService) {}

  @Post()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateBloodBatchDto,
  ) {
    return this.bloodBatchService.create(dto, actor);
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
    @Query() query: ListBatchesQuery,
  ) {
    const page = parsePositiveInt(query.page, 1);
    const limit = Math.min(parsePositiveInt(query.limit, 20), 100);

    if (
      query.bloodGroup &&
      !(Object.values(BloodGroup) as string[]).includes(query.bloodGroup)
    ) {
      throw new BadRequestException('Invalid bloodGroup query value.');
    }

    if (query.status && !(Object.values(BatchStatus) as string[]).includes(query.status)) {
      throw new BadRequestException('Invalid status query value.');
    }

    const expiringInDays = query.expiringInDays
      ? parsePositiveInt(query.expiringInDays, 0)
      : undefined;

    if (query.expiringInDays && (!expiringInDays || expiringInDays <= 0)) {
      throw new BadRequestException('expiringInDays must be a positive integer.');
    }

    return this.bloodBatchService.list(actor, {
      inventoryId: query.inventoryId,
      branchId: query.branchId,
      bloodGroup: query.bloodGroup as BloodGroup | undefined,
      status: query.status as BatchStatus | undefined,
      expiringInDays,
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
    return this.bloodBatchService.findById(id, actor);
  }

  @Patch(':id/use')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  use(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UseBloodBatchDto,
  ) {
    return this.bloodBatchService.use(id, dto, actor);
  }

  @Patch(':id/discard')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  discard(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: DiscardBloodBatchDto,
  ) {
    return this.bloodBatchService.discard(id, dto, actor);
  }

  @Patch(':id/expire')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  expire(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: ExpireBloodBatchDto,
  ) {
    return this.bloodBatchService.expire(id, dto, actor);
  }
}
