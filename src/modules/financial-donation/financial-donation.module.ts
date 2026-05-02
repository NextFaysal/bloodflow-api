import { Module } from "@nestjs/common"
import { PrismaModule } from "../../common/prisma/prisma.module"
import { FinancialDonationController } from "./financial-donation.controller"
import { FinancialDonationService } from "./financial-donation.service"
import { BkashController } from "./bkash.controller"
import { BkashService } from "./bkash.service"

@Module({
  imports: [PrismaModule],
  controllers: [FinancialDonationController, BkashController],
  providers: [FinancialDonationService, BkashService],
  exports: [FinancialDonationService, BkashService],
})
export class FinancialDonationModule {}
