import { Module } from "@nestjs/common"
import { PrismaModule } from "../../common/prisma/prisma.module"
import { EmailModule } from "../../common/email/email.module"
import { NotificationModule } from "../notification/notification.module"
import { BloodBatchController } from "./blood-batch.controller"
import { BloodBatchService } from "./blood-batch.service"
import { BatchExpiryScheduler } from "./batch-expiry.scheduler"

@Module({
  imports: [PrismaModule, EmailModule, NotificationModule],
  controllers: [BloodBatchController],
  providers: [BloodBatchService, BatchExpiryScheduler],
  exports: [BloodBatchService],
})
export class BloodBatchModule {}
