import { Module } from '@nestjs/common';
import { RewardModule } from '../reward/reward.module';
import { TeamModule } from '../team/team.module';
import { LeaderboardController } from './leaderboard.controller';

@Module({
  imports: [RewardModule, TeamModule],
  controllers: [LeaderboardController],
})
export class LeaderboardModule {}
