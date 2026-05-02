import {
  ModerationTargetType,
  ReportStatus,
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
import { CreateReportDto } from './dto/create-report.dto';
import { UpdateReportStatusDto } from './dto/update-report-status.dto';
import { ReportService } from './report.service';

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

@ApiTags('Reports')
@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportController {
  constructor(private readonly reportService: ReportService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateReportDto,
  ) {
    return this.reportService.create(actor, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('status') status?: string,
    @Query('targetType') targetType?: string,
    @Query('mine') mine = 'false',
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedStatus: ReportStatus | undefined;
    let parsedTargetType: ModerationTargetType | undefined;

    if (status) {
      if (!(Object.values(ReportStatus) as string[]).includes(status)) {
        throw new BadRequestException('Invalid report status filter.');
      }
      parsedStatus = status as ReportStatus;
    }

    if (targetType) {
      if (!(Object.values(ModerationTargetType) as string[]).includes(targetType)) {
        throw new BadRequestException('Invalid report targetType filter.');
      }
      parsedTargetType = targetType as ModerationTargetType;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.reportService.list(actor, {
      status: parsedStatus,
      targetType: parsedTargetType,
      mine: mine === 'true',
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.reportService.getById(id, actor);
  }

  @Patch(':id/status')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.VOLUNTEER_MOD,
  )
  updateStatus(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateReportStatusDto,
  ) {
    return this.reportService.updateStatus(id, actor, dto.status);
  }
}
