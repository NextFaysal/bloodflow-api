import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { VolunteerFeedService } from '../volunteer/volunteer.feed.service';
import { FeedRecommendationService } from './feed.recommendation.service';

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

function parseNumber(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return parsed;
}

@ApiTags('Feed')
@Controller('feed')
@UseGuards(JwtAuthGuard)
export class FeedController {
  constructor(
    private readonly feedRecommendationService: FeedRecommendationService,
    private readonly volunteerFeedService: VolunteerFeedService,
  ) {}

  @Get()
  getPersonalizedFeed(
    @CurrentUser() actor: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.feedRecommendationService.getPersonalizedFeed(actor.sub, {
      page: parsePositiveInteger(page, 1),
      limit: Math.min(parsePositiveInteger(limit, 20), 100),
    });
  }

  @Get('volunteer')
  getVolunteerFeed(
    @CurrentUser() actor: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('minScore') minScore = '0.5',
    @Query('taskType') taskType?: string,
    @Query('minHours') minHours = '',
    @Query('sortBy') sortBy?: string,
  ) {
    const normalizedSortBy = sortBy?.trim().toUpperCase() === 'RECENT' ? 'RECENT' : 'SCORE';
    const parsedMinHours =
      minHours.trim().length > 0 ? parseNumber(minHours, 0) : undefined;

    return this.volunteerFeedService.listVolunteerFeed({
      actorId: actor.sub,
      page: parsePositiveInteger(page, 1),
      limit: Math.min(parsePositiveInteger(limit, 20), 100),
      minScore: parseNumber(minScore, 0.5),
      taskType: taskType?.trim() || undefined,
      minHours: parsedMinHours,
      sortBy: normalizedSortBy,
    });
  }

  @Get('nearby')
  getNearbyFeed(
    @CurrentUser() actor: AuthUser,
    @Query('radiusKm') radiusKm = '10',
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.feedRecommendationService.getNearbyFeed(actor.sub, {
      radiusKm: parseNumber(radiusKm, 10),
      page: parsePositiveInteger(page, 1),
      limit: Math.min(parsePositiveInteger(limit, 20), 100),
    });
  }
}
