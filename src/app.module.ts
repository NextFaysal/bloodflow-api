import { Module } from "@nestjs/common"
import { ConfigModule } from "@nestjs/config"
import { APP_GUARD } from "@nestjs/core"
import { ScheduleModule } from "@nestjs/schedule"
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler"
import { LoggerModule } from "./common/logger/logger.module"
import { PrismaModule } from "./common/prisma/prisma.module"
import { RealtimeModule } from "./common/realtime/realtime.module"
import { RuntimeSettingsModule } from "./common/runtime-settings/runtime-settings.module"
import { OpenAiModule } from "./common/openai/openai.module"
import { EmailModule } from "./common/email/email.module"
import { AuthModule } from "./modules/auth/auth.module"
import { AdminModule } from "./modules/admin/admin.module"
import { BloodRequestModule } from "./modules/blood-request/blood-request.module"
import { AiUrgencyModule } from "./modules/ai-urgency/ai-urgency.module"
import { AlertModule } from "./modules/alert/alert.module"
import { BranchModule } from "./modules/branch/branch.module"
import { DonationHistoryModule } from "./modules/donation-history/donation-history.module"
import { EligibilityModule } from "./modules/eligibility/eligibility.module"
import { FinancialDonationModule } from "./modules/financial-donation/financial-donation.module"
import { FollowUpModule } from "./modules/follow-up/follow-up.module"
import { FoundationModule } from "./modules/foundation/foundation.module"
import { FeedModule } from "./modules/feed/feed.module"
import { FriendModule } from "./modules/friend/friend.module"
import { GroupModule } from "./modules/group/group.module"
import { GuardianModule } from "./modules/guardian/guardian.module"
import { HealthModule } from "./modules/health/health.module"
import { HospitalModule } from "./modules/hospital/hospital.module"
import { InventoryModule } from "./modules/inventory/inventory.module"
import { LeaderboardModule } from "./modules/leaderboard/leaderboard.module"
import { ConversationModule } from "./modules/conversation/conversation.module"
import { MessageModule } from "./modules/message/message.module"
import { MediaModule } from "./modules/media/media.module"
import { ModerationModule } from "./modules/moderation/moderation.module"
import { NotificationModule } from "./modules/notification/notification.module"
import { PostModule } from "./modules/post/post.module"
import { QrModule } from "./modules/qr/qr.module"
import { CommentModule } from "./modules/comment/comment.module"
import { ReportModule } from "./modules/report/report.module"
import { ReviewModule } from "./modules/review/review.module"
import { ReferralModule } from "./modules/referral/referral.module"
import { RewardModule } from "./modules/reward/reward.module"
import { ShareModule } from "./modules/share/share.module"
import { SocialModule } from "./modules/social/social.module"
import { StockTransferModule } from "./modules/stock-transfer/stock-transfer.module"
import { StockLogModule } from "./modules/stock-log/stock-log.module"
import { BloodBatchModule } from "./modules/blood-batch/blood-batch.module"
import { SocialKitModule } from "./modules/social-kit/social-kit.module"
import { TeamModule } from "./modules/team/team.module"
import { UserModule } from "./modules/user/user.module"
import { SmsModule } from "./modules/sms/sms.module"
import { VolunteerModule } from "./modules/volunteer/volunteer.module"

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        name: "global",
        ttl: 60_000, // 60 seconds window
        limit: 100, // max 100 requests per window per IP
      },
      {
        name: "auth",
        ttl: 60_000,
        limit: 10, // stricter limit for auth endpoints
      },
    ]),
    LoggerModule,
    PrismaModule,
    RuntimeSettingsModule,
    RealtimeModule,
    OpenAiModule,
    EmailModule,
    AuthModule,
    AdminModule,
    AiUrgencyModule,
    AlertModule,
    BloodRequestModule,
    UserModule,
    HealthModule,
    FoundationModule,
    BranchModule,
    InventoryModule,
    LeaderboardModule,
    HospitalModule,
    DonationHistoryModule,
    FinancialDonationModule,
    FollowUpModule,
    EligibilityModule,
    GuardianModule,
    RewardModule,
    VolunteerModule,
    FriendModule,
    GroupModule,
    FeedModule,
    TeamModule,
    QrModule,
    ConversationModule,
    MessageModule,
    MediaModule,
    ModerationModule,
    PostModule,
    CommentModule,
    SocialModule,
    ShareModule,
    ReportModule,
    ReviewModule,
    ReferralModule,
    NotificationModule,
    StockTransferModule,
    StockLogModule,
    BloodBatchModule,
    SocialKitModule,
    SmsModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
