import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { PostService } from '../post/post.service';
import { VolunteerActivityService } from './volunteer.activity.service';
import { VolunteerFeedService } from './volunteer.feed.service';

class RecordActivityDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  actionKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  postContent?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  mediaUrls?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(80)
  taskType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  locationLabel?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(24)
  hoursSpent?: number;
}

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

@ApiTags('Volunteer')
@Controller('volunteer')
@UseGuards(JwtAuthGuard)
export class VolunteerController {
  constructor(
    private readonly volunteerActivityService: VolunteerActivityService,
    private readonly volunteerFeedService: VolunteerFeedService,
    private readonly postService: PostService,
  ) {}

  @Get('stats')
  getStats(@CurrentUser() actor: AuthUser) {
    return this.volunteerActivityService.getVolunteerStats(actor.sub);
  }

  @Get('feed')
  listVolunteerFeed(
    @CurrentUser() actor: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('minScore') minScore = '0.5',
  ) {
    return this.volunteerFeedService.listVolunteerFeed({
      actorId: actor.sub,
      page: parsePositiveInteger(page, 1),
      limit: Math.min(parsePositiveInteger(limit, 20), 100),
      minScore: parseNumber(minScore, 0.5),
    });
  }

  @Post('activity')
  recordActivity(
    @CurrentUser() actor: AuthUser,
    @Body() dto: RecordActivityDto,
  ) {
    return this.recordActivityAndOptionalPost(actor.sub, dto);
  }

  private async recordActivityAndOptionalPost(actorId: string, dto: RecordActivityDto) {
    const normalizedTaskType = dto.taskType?.trim().toUpperCase() || 'GENERAL';
    const normalizedActionKey =
      dto.actionKey?.trim() || `VOLUNTEER_${normalizedTaskType}`;

    const activity = await this.volunteerActivityService.registerSocialAction({
      userId: actorId,
      actionKey: normalizedActionKey,
      requestedPoints: 0,
      metadata: {
        taskType: normalizedTaskType,
        locationLabel: dto.locationLabel?.trim() || null,
        hoursSpent: typeof dto.hoursSpent === 'number' ? dto.hoursSpent : null,
        source: 'volunteer.activity',
      },
    });

    const postContent = dto.postContent?.trim();
    const hasMedia = Array.isArray(dto.mediaUrls) && dto.mediaUrls.length > 0;

    let post: Awaited<ReturnType<PostService['create']>> | null = null;
    if ((postContent && postContent.length > 0) || hasMedia) {
      post = await this.postService.create(actorId, {
        content: postContent || 'Completed a volunteer activity today.',
        visibility: 'PUBLIC',
        mediaUrls: dto.mediaUrls,
        metadata: {
          category: 'VOLUNTEER_ACTIVITY',
          actionKey: normalizedActionKey,
          taskType: normalizedTaskType,
          locationLabel: dto.locationLabel?.trim() || null,
          hoursSpent: typeof dto.hoursSpent === 'number' ? dto.hoursSpent : null,
          source: 'volunteer.activity',
        },
      });
    }

    return {
      activity,
      post,
    };
  }

  @Patch('jobs/recalculate-scores')
  async recalculateScores(@CurrentUser() actor: AuthUser) {
    this.assertAdmin(actor.role);
    return this.volunteerActivityService.recalculateVolunteerScoresForAllUsers();
  }

  @Patch('jobs/reset-weekly-cap')
  async resetWeeklyCap(@CurrentUser() actor: AuthUser) {
    this.assertAdmin(actor.role);
    return this.volunteerActivityService.resetWeeklyActionPoints();
  }

  @Patch('jobs/reset-broken-streaks')
  async resetBrokenStreaks(@CurrentUser() actor: AuthUser) {
    this.assertAdmin(actor.role);
    return this.volunteerActivityService.resetBrokenStreaks();
  }

  private assertAdmin(role: UserRole): void {
    if (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    ) {
      return;
    }

    throw new ForbiddenException('Only platform admin can run this action.');
  }
}
