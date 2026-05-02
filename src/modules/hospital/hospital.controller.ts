import { UserRole } from '@prisma/client';
import {
  Body,
  Controller,
  Delete,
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
import { CreateHospitalDto, UpdateHospitalDto } from './dto/hospital.dto';
import { HospitalService } from './hospital.service';

@ApiTags('Hospitals')
@Controller('hospitals')
export class HospitalController {
  constructor(private readonly hospitalService: HospitalService) {}

  @Get()
  list(
    @Query('division') division?: string,
    @Query('district') district?: string,
    @Query('search') search?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.hospitalService.list(
      division,
      district,
      search,
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
    );
  }

  @Get(':id')
  findById(@Param('id') id: string) {
    return this.hospitalService.findById(id);
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateHospitalDto,
  ) {
    return this.hospitalService.create(dto, actor);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateHospitalDto,
  ) {
    return this.hospitalService.update(id, dto, actor);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  remove(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.hospitalService.remove(id, actor);
  }
}
