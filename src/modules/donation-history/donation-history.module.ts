import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { DonationHistoryController } from './donation-history.controller';
import { DonationHistoryService } from './donation-history.service';

@Module({
  imports: [PrismaModule],
  controllers: [DonationHistoryController],
  providers: [DonationHistoryService],
  exports: [DonationHistoryService],
})
export class DonationHistoryModule {}
