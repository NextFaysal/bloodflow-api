import { PaymentStatus, UserRole } from '@prisma/client';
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
import { CreateFinancialDonationDto } from './dto/create-financial-donation.dto';
import { UpdateFinancialDonationStatusDto } from './dto/update-financial-donation-status.dto';
import { FinancialDonationService } from './financial-donation.service';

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

@ApiTags('Financial Donations')
@Controller('donations/financial')
@UseGuards(JwtAuthGuard)
export class FinancialDonationController {
  constructor(
    private readonly financialDonationService: FinancialDonationService,
  ) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateFinancialDonationDto,
  ) {
    return this.financialDonationService.create(actor, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('mine') mine = 'true',
    @Query('status') status?: string,
    @Query('userId') userId?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedStatus: PaymentStatus | undefined;
    if (status) {
      if (!(Object.values(PaymentStatus) as string[]).includes(status)) {
        throw new BadRequestException('Invalid payment status filter.');
      }
      parsedStatus = status as PaymentStatus;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.financialDonationService.list(actor, {
      mine: mine === 'true',
      status: parsedStatus,
      userId,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.financialDonationService.getById(id, actor);
  }

  @Patch(':id/status')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  updateStatus(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateFinancialDonationStatusDto,
  ) {
    return this.financialDonationService.updateStatus(id, actor, dto);
  }
}
