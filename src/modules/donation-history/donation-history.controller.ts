import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { DonationHistoryService } from './donation-history.service';

@ApiTags('Donation History')
@Controller('donations')
@UseGuards(JwtAuthGuard)
export class DonationHistoryController {
  constructor(private readonly donationHistoryService: DonationHistoryService) {}

  @Get('me')
  getMyHistory(
    @CurrentUser() user: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.donationHistoryService.getMyHistory(
      user.sub,
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
    );
  }

  @Get('stats')
  getStats(@CurrentUser() user: AuthUser) {
    return this.donationHistoryService.getStats(user.sub);
  }

  @Get(':id')
  getById(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    return this.donationHistoryService.getDonationById(id, user.sub);
  }
}
