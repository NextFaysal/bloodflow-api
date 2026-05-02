import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { ShareController } from './share.controller';
import { ShareAttributionService } from './share.attribution.service';

@Module({
  imports: [PrismaModule, NotificationModule],
  controllers: [ShareController],
  providers: [ShareAttributionService],
  exports: [ShareAttributionService],
})
export class ShareModule {}
