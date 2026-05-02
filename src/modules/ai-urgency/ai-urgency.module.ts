import { Module } from "@nestjs/common"
import { PrismaModule } from "../../common/prisma/prisma.module"
import { OpenAiModule } from "../../common/openai/openai.module"
import { AiUrgencyController } from "./ai-urgency.controller"
import { AiUrgencyService } from "./ai-urgency.service"

@Module({
  imports: [PrismaModule, OpenAiModule],
  controllers: [AiUrgencyController],
  providers: [AiUrgencyService],
  exports: [AiUrgencyService],
})
export class AiUrgencyModule {}
