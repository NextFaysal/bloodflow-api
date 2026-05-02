import { Module } from "@nestjs/common"
import { PrismaModule } from "../../common/prisma/prisma.module"
import { GuardianModule } from "../guardian/guardian.module"
import { SmsModule } from "../sms/sms.module"
import { AlertController } from "./alert.controller"
import { AlertService } from "./alert.service"

@Module({
  imports: [PrismaModule, GuardianModule, SmsModule],
  controllers: [AlertController],
  providers: [AlertService],
  exports: [AlertService],
})
export class AlertModule {}
