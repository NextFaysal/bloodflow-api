import { BloodGroup, UserRole } from '@prisma/client';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { UpdateLocationDto } from './dto/update-location.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UserService } from './user.service';

@ApiTags('Users')
@Controller('users')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.userService.findMe(user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('me/profile')
  updateProfile(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.userService.updateProfile(user.sub, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Put('me/location')
  updateLocation(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateLocationDto,
  ) {
    return this.userService.updateLocation(user.sub, dto);
  }

  @Get('donors')
  searchDonors(
    @Query('blood') blood?: string,
    @Query('q') q?: string,
    @Query('division') division?: string,
    @Query('district') district?: string,
    @Query('thana') thana?: string,
    @Query('availability') availability?: 'ALL' | 'AVAILABLE' | 'UNAVAILABLE',
    @Query('lastDonation')
    lastDonation?:
      | 'ALL'
      | 'NEVER'
      | 'WITHIN_3M'
      | 'WITHIN_6M'
      | 'WITHIN_12M'
      | 'OVER_12M',
    @Query('donationEligibility')
    donationEligibility?: 'ALL' | 'ELIGIBLE_NOW' | 'COOLDOWN',
    @Query('lastDonationFrom') lastDonationFrom?: string,
    @Query('lastDonationTo') lastDonationTo?: string,
    @Query('availableOnly') availableOnly = 'true',
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (blood && !(Object.values(BloodGroup) as string[]).includes(blood)) {
      throw new BadRequestException('Invalid blood group.');
    }

    return this.userService.searchDonors(
      blood as BloodGroup | undefined,
      q,
      division,
      district,
      thana,
      availability,
      lastDonation,
      donationEligibility,
      lastDonationFrom,
      lastDonationTo,
      availableOnly === 'true',
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  @Get('admin/donors')
  searchDonorsForAdmin(
    @Query('blood') blood?: string,
    @Query('q') q?: string,
    @Query('division') division?: string,
    @Query('district') district?: string,
    @Query('thana') thana?: string,
    @Query('availability') availability?: 'ALL' | 'AVAILABLE' | 'UNAVAILABLE',
    @Query('lastDonation')
    lastDonation?:
      | 'ALL'
      | 'NEVER'
      | 'WITHIN_3M'
      | 'WITHIN_6M'
      | 'WITHIN_12M'
      | 'OVER_12M',
    @Query('donationEligibility')
    donationEligibility?: 'ALL' | 'ELIGIBLE_NOW' | 'COOLDOWN',
    @Query('accountStatus')
    accountStatus?: 'ALL' | 'ACTIVE' | 'DEACTIVATED' | 'BANNED',
    @Query('lastDonationFrom') lastDonationFrom?: string,
    @Query('lastDonationTo') lastDonationTo?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (blood && !(Object.values(BloodGroup) as string[]).includes(blood)) {
      throw new BadRequestException('Invalid blood group.');
    }

    return this.userService.searchDonors(
      blood as BloodGroup | undefined,
      q,
      division,
      district,
      thana,
      availability,
      lastDonation,
      donationEligibility,
      lastDonationFrom,
      lastDonationTo,
      false,
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
      accountStatus,
    );
  }

  @Get('profile/:slug')
  findPublicProfile(@Param('slug') slug: string) {
    return this.userService.findPublicProfile(slug);
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile/:slug/activity')
  getProfileActivity(
    @CurrentUser() actor: AuthUser,
    @Param('slug') slug: string,
    @Query('limit') limit = '10',
  ) {
    return this.userService.getProfileActivity(
      slug,
      actor.sub,
      Number.parseInt(limit, 10),
    );
  }

  @Get('qr/:qrCode')
  findByQrCode(@Param('qrCode') qrCode: string) {
    return this.userService.findByQrCode(qrCode);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  @Patch(':id/admin')
  adminUpdateUser(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() data: { isActive?: boolean; isBanned?: boolean; role?: UserRole },
  ) {
    return this.userService.adminUpdateUser(id, data, actor);
  }
}

