import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { PostModule } from '../post/post.module';
import { VolunteerController } from './volunteer.controller';
import { VolunteerActivityService } from './volunteer.activity.service';
import { VolunteerFeedService } from './volunteer.feed.service';

@Module({
  imports: [PrismaModule, PostModule],
  controllers: [VolunteerController],
  providers: [VolunteerActivityService, VolunteerFeedService],
  exports: [VolunteerActivityService, VolunteerFeedService],
})
export class VolunteerModule {}
