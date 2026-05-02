import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { VolunteerModule } from '../volunteer/volunteer.module';
import { FeedController } from './feed.controller';
import { FeedRecommendationService } from './feed.recommendation.service';

@Module({
  imports: [PrismaModule, VolunteerModule],
  controllers: [FeedController],
  providers: [FeedRecommendationService],
  exports: [FeedRecommendationService],
})
export class FeedModule {}
