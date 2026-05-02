import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { ReferralService } from './referral.service';

@ApiTags('Referrals')
@Controller('referrals')
@UseGuards(JwtAuthGuard)
export class ReferralController {
  constructor(private readonly referralService: ReferralService) {}

  @Get('me')
  getMyReferrals(
    @CurrentUser() user: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.referralService.getMyReferrals(
      user.sub,
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
    );
  }

  @Get('stats')
  getStats(@CurrentUser() user: AuthUser) {
    return this.referralService.getReferralStats(user.sub);
  }
}
