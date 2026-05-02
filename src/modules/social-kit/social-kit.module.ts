import { Module } from "@nestjs/common"
import { PrismaModule } from "../../common/prisma/prisma.module"
import { OpenAiModule } from "../../common/openai/openai.module"
import { SocialKitController } from "./social-kit.controller"
import { SocialKitService } from "./social-kit.service"

@Module({
  imports: [PrismaModule, OpenAiModule],
  controllers: [SocialKitController],
  providers: [SocialKitService],
  exports: [SocialKitService],
})
export class SocialKitModule {}
