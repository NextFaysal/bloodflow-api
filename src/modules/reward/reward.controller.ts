import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { RewardService } from './reward.service';

@ApiTags('Rewards')
@Controller('rewards')
export class RewardController {
  constructor(private readonly rewardService: RewardService) {}

  @UseGuards(JwtAuthGuard)
  @Get('me')
  getMyAccount(@CurrentUser() user: AuthUser) {
    return this.rewardService.getAccount(user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get('transactions')
  getTransactions(
    @CurrentUser() user: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.rewardService.getTransactions(
      user.sub,
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
    );
  }

  @Get('leaderboard')
  getLeaderboard(
    @Query('scope') scope: 'national' | 'division' | 'district' = 'national',
    @Query('location') location?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.rewardService.getLeaderboard(
      scope,
      location,
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
    );
  }
}
