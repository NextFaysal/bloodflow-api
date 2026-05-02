import { ReviewDecision, UserRole } from '@prisma/client';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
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
import { CreateReviewDto } from './dto/create-review.dto';
import { ReviewService } from './review.service';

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

@ApiTags('Reviews')
@Controller('reviews')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.ADMIN_SYSTEM,
  UserRole.ADMIN_BF,
  UserRole.VOLUNTEER_MOD,
)
export class ReviewController {
  constructor(private readonly reviewService: ReviewService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviewService.create(actor, dto);
  }

  @Get()
  list(
    @Query('reportId') reportId?: string,
    @Query('reviewerId') reviewerId?: string,
    @Query('decision') decision?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedDecision: ReviewDecision | undefined;
    if (decision) {
      if (!(Object.values(ReviewDecision) as string[]).includes(decision)) {
        throw new BadRequestException('Invalid review decision filter.');
      }
      parsedDecision = decision as ReviewDecision;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.reviewService.list({
      reportId,
      reviewerId,
      decision: parsedDecision,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get(':id')
  getById(@Param('id') id: string) {
    return this.reviewService.getById(id);
  }
}
