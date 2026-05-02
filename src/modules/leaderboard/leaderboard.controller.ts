import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RewardService } from '../reward/reward.service';
import { TeamService } from '../team/team.service';

type LeaderboardScope = 'national' | 'division' | 'district';
type LeaderboardEntity = 'users' | 'teams';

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

@ApiTags('Leaderboard')
@Controller('leaderboard')
export class LeaderboardController {
  constructor(
    private readonly rewardService: RewardService,
    private readonly teamService: TeamService,
  ) {}

  @Get()
  getLeaderboard(
    @Query('entity') entity = 'users',
    @Query('scope') scope = 'national',
    @Query('location') location?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const parsedEntity = this.parseEntity(entity);
    const parsedScope = this.parseScope(scope);
    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    if (parsedEntity === 'teams') {
      return this.teamService.getLeaderboard(
        parsedScope,
        location,
        safePage,
        safeLimit,
      );
    }

    return this.rewardService.getLeaderboard(
      parsedScope,
      location,
      safePage,
      safeLimit,
    );
  }

  @Get('users')
  getUsersLeaderboard(
    @Query('scope') scope = 'national',
    @Query('location') location?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const parsedScope = this.parseScope(scope);
    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.rewardService.getLeaderboard(
      parsedScope,
      location,
      safePage,
      safeLimit,
    );
  }

  @Get('teams')
  getTeamsLeaderboard(
    @Query('scope') scope = 'national',
    @Query('location') location?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    const parsedScope = this.parseScope(scope);
    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.teamService.getLeaderboard(
      parsedScope,
      location,
      safePage,
      safeLimit,
    );
  }

  private parseScope(scope: string): LeaderboardScope {
    if (!['national', 'division', 'district'].includes(scope)) {
      throw new BadRequestException(
        "scope must be one of: 'national', 'division', 'district'.",
      );
    }

    return scope as LeaderboardScope;
  }

  private parseEntity(entity: string): LeaderboardEntity {
    if (!['users', 'teams'].includes(entity)) {
      throw new BadRequestException("entity must be either 'users' or 'teams'.");
    }

    return entity as LeaderboardEntity;
  }
}
