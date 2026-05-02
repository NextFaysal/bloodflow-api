import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { JobsModule } from '../jobs/jobs.module';
import { ConversationModule } from '../conversation/conversation.module';
import { NotificationModule } from '../notification/notification.module';
import { ShareModule } from '../share/share.module';
import { BloodRequestController } from './blood-request.controller';
import { BloodRequestDonorController } from './blood-request-donor.controller';
import { BloodRequestService } from './blood-request.service';
import { BloodRequestDonorService } from './blood-request-donor.service';
import { DonorMatchingService } from './donor-matching.service';

@Module({
  imports: [PrismaModule, JobsModule, ShareModule, NotificationModule, ConversationModule],
  controllers: [BloodRequestController, BloodRequestDonorController],
  providers: [BloodRequestService, BloodRequestDonorService, DonorMatchingService],
  exports: [BloodRequestService, BloodRequestDonorService, DonorMatchingService],
})
export class BloodRequestModule {}
