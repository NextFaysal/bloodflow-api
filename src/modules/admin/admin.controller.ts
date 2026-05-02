import { UserRole } from '@prisma/client';
import {
  Body,
  Controller,
  Get,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UpdateAdminSettingsDto } from './dto/update-admin-settings.dto';
import { AdminService } from './admin.service';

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

@ApiTags('Admin')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('overview')
  getOverview() {
    return this.adminService.getOverview();
  }

  @Get('analytics')
  getAnalytics(@Query('days') days = '30') {
    const safeDays = Math.min(parsePositiveInteger(days, 30), 90);
    return this.adminService.getAnalytics(safeDays);
  }

  @Get('health/deep')
  getDeepHealth() {
    return this.adminService.getDeepHealth();
  }

  @Get('settings')
  getSettings() {
    return this.adminService.getSettings();
  }

  @Get('activity')
  getActivity(@Query('page') page = '1', @Query('limit') limit = '20') {
    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);
    return this.adminService.getActivityFeed(safePage, safeLimit);
  }

  @Patch('settings')
  updateSettings(@Body() dto: UpdateAdminSettingsDto) {
    return this.adminService.updateSettings(dto);
  }
}
