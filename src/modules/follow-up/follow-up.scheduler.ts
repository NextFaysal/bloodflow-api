import { Injectable, Logger } from "@nestjs/common"
import { Cron, CronExpression } from "@nestjs/schedule"
import { FollowUpStatus, NotificationType } from "@prisma/client"
import { PrismaService } from "../../common/prisma/prisma.service"
import { EmailService } from "../../common/email/email.service"
import { NotificationService } from "../notification/notification.service"
import { ConfigService } from "@nestjs/config"

/**
 * Automated 24-hour follow-up health check scheduler.
 *
 * When a donor completes a donation (status = DONATED), this scheduler:
 * 1. Creates a follow-up record scheduled for 24 hours later
 * 2. Sends an in-app notification + email to the donor
 * 3. Runs a periodic check to mark missed follow-ups
 */
@Injectable()
export class FollowUpScheduler {
  private readonly logger = new Logger(FollowUpScheduler.name)
  private readonly frontendUrl: string

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly notificationService: NotificationService,
    private readonly configService: ConfigService,
  ) {
    this.frontendUrl =
      this.configService.get<string>("FRONTEND_URL") ?? "http://localhost:4000"
  }

  /**
   * Schedule a 24-hour follow-up health check for a donor after donation.
   * Called when a donor's status changes to DONATED.
   */
  async scheduleFollowUp(params: {
    userId: string
    requestId: string
    donationId: string
  }): Promise<void> {
    const sentAt = new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 hours from now

    // Check if a follow-up already exists
    const existing = await this.prisma.donationFollowUp.findFirst({
      where: {
        userId: params.userId,
        requestId: params.requestId,
        status: { in: [FollowUpStatus.PENDING, FollowUpStatus.RESPONDED] },
      },
      select: { id: true },
    })

    if (existing) {
      this.logger.debug(
        `Follow-up already exists for user ${params.userId}, request ${params.requestId}.`,
      )
      return
    }

    // Create the follow-up record
    const followUp = await this.prisma.donationFollowUp.create({
      data: {
        userId: params.userId,
        requestId: params.requestId,
        sentAt,
        status: FollowUpStatus.PENDING,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            profile: {
              select: { name: true },
            },
          },
        },
        request: {
          select: {
            id: true,
            title: true,
            blood: true,
            hospitalName: true,
          },
        },
      },
    })

    this.logger.log(
      `Scheduled 24-hour follow-up for user ${params.userId} (followUp: ${followUp.id}).`,
    )

    // Send immediate notification that a follow-up will be sent
    const donorName = followUp.user.profile?.name ?? "Donor"

    try {
      await this.notificationService.create({
        userId: params.userId,
        title: "💚 Thank you for donating!",
        body: `We'll check on your health in 24 hours. Stay hydrated and rest well!`,
        type: NotificationType.SYSTEM,
        data: {
          followUpId: followUp.id,
          requestId: params.requestId,
          action: "donation_thank_you",
        },
      })
    } catch (error) {
      this.logger.warn(
        `Failed to send thank-you notification to user ${params.userId}: ${error}`,
      )
    }

    // Schedule the 24-hour email (we'll use a delayed approach via the cron check)
    // The actual email will be sent when the cron job detects the follow-up is due
  }

  /**
   * Run periodically to send follow-up emails for due follow-ups
   * and mark overdue ones as missed.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async processDueFollowUps(): Promise<{
    sent: number
    missed: number
  }> {
    const now = new Date()

    // Find follow-ups that are due (sentAt <= now) and still PENDING
    const dueFollowUps = await this.prisma.donationFollowUp.findMany({
      where: {
        status: FollowUpStatus.PENDING,
        sentAt: { lte: now },
        // Only follow-ups created in the last 72 hours (avoid very old ones)
        createdAt: { gte: new Date(now.getTime() - 72 * 60 * 60 * 1000) },
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            profile: {
              select: { name: true },
            },
          },
        },
        request: {
          select: {
            id: true,
            slug: true,
            title: true,
            blood: true,
            hospitalName: true,
          },
        },
      },
      take: 100, // Process in batches
    })

    let sentCount = 0

    for (const followUp of dueFollowUps) {
      const donorName = followUp.user.profile?.name ?? "Donor"
      const donationDate = followUp.createdAt.toLocaleDateString("en-BD", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })

      // Send in-app notification
      try {
        await this.notificationService.create({
          userId: followUp.userId,
          title: "💚 Post-Donation Health Check",
          body: `How are you feeling after your donation on ${donationDate}? Please complete a quick health check.`,
          type: NotificationType.SYSTEM,
          data: {
            followUpId: followUp.id,
            requestId: followUp.requestId,
            action: "follow_up_health_check",
          },
        })
      } catch (error) {
        this.logger.warn(
          `Failed to send follow-up notification to user ${followUp.userId}: ${error}`,
        )
      }

      // Send email
      if (followUp.user.email) {
        try {
          await this.emailService.sendFollowUpHealthCheck({
            to: followUp.user.email,
            donorName,
            donationDate,
            requestId: followUp.requestId ?? "",
            frontendUrl: this.frontendUrl,
          })
        } catch (error) {
          this.logger.warn(
            `Failed to send follow-up email to ${followUp.user.email}: ${error}`,
          )
        }
      }

      sentCount++
    }

    // Mark follow-ups as missed if they're overdue by more than 48 hours
    const missedCutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000)
    const missedResult = await this.prisma.donationFollowUp.updateMany({
      where: {
        status: FollowUpStatus.PENDING,
        sentAt: { lte: missedCutoff },
      },
      data: {
        status: FollowUpStatus.MISSED,
      },
    })

    if (sentCount > 0 || missedResult.count > 0) {
      this.logger.log(
        `Follow-up processing: ${sentCount} sent, ${missedResult.count} marked missed.`,
      )
    }

    return { sent: sentCount, missed: missedResult.count }
  }
}
