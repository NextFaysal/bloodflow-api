import { Module } from "@nestjs/common"
import { PrismaModule } from "../../common/prisma/prisma.module"
import { EmailModule } from "../../common/email/email.module"
import { NotificationModule } from "../notification/notification.module"
import { FollowUpController } from "./follow-up.controller"
import { FollowUpService } from "./follow-up.service"
import { FollowUpScheduler } from "./follow-up.scheduler"

@Module({
  imports: [PrismaModule, EmailModule, NotificationModule],
  controllers: [FollowUpController],
  providers: [FollowUpService, FollowUpScheduler],
  exports: [FollowUpService, FollowUpScheduler],
})
export class FollowUpModule {}
