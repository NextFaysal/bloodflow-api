import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { CommentModule } from '../comment/comment.module';
import { NotificationModule } from '../notification/notification.module';
import { PostModule } from '../post/post.module';
import { VolunteerModule } from '../volunteer/volunteer.module';
import { SocialController } from './social.controller';
import { SocialInteractionService } from './social.interaction.service';

@Module({
  imports: [
    PrismaModule,
    PostModule,
    CommentModule,
    NotificationModule,
    VolunteerModule,
  ],
  controllers: [SocialController],
  providers: [SocialInteractionService],
  exports: [SocialInteractionService],
})
export class SocialModule {}
