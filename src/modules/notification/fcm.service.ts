import { Injectable, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import * as firebaseAdmin from "firebase-admin"
import { PrismaService } from "../../common/prisma/prisma.service"

export interface FcmMessagePayload {
  title: string
  body: string
  icon?: string
  clickAction?: string
  data?: Record<string, string>
}

export interface FcmSendResult {
  success: number
  failed: number
  invalidTokensRemoved: number
}

@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name)
  private app: firebaseAdmin.app.App | null = null
  private readonly enabled: boolean

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.enabled = this.configService.get<string>("FCM_ENABLED") === "true"

    if (this.enabled) {
      try {
        const projectId = this.configService.get<string>("FCM_PROJECT_ID")
        const clientEmail = this.configService.get<string>("FCM_CLIENT_EMAIL")
        const privateKey = this.configService
          .get<string>("FCM_PRIVATE_KEY")
          ?.replace(/\\n/g, "\n")

        if (projectId && clientEmail && privateKey) {
          this.app = firebaseAdmin.initializeApp({
            credential: firebaseAdmin.credential.cert({
              projectId,
              clientEmail,
              privateKey,
            }),
          })
          this.logger.log("Firebase Cloud Messaging initialized successfully")
        } else {
          this.logger.warn(
            "FCM_ENABLED=true but credentials incomplete. Check FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY.",
          )
          this.enabled = false
        }
      } catch (error) {
        this.logger.error(
          `Failed to initialize Firebase: ${(error as Error).message}`,
        )
        this.enabled = false
      }
    } else {
      this.logger.log("FCM push notifications are DISABLED")
    }
  }

  /**
   * Send an FCM push notification to a specific user (all their devices).
   */
  async sendToUser(
    userId: string,
    payload: FcmMessagePayload,
  ): Promise<FcmSendResult> {
    if (!this.enabled || !this.app) {
      return { success: 0, failed: 0, invalidTokensRemoved: 0 }
    }

    const tokens = await this.prisma.fcmToken.findMany({
      where: { userId },
      select: { id: true, token: true },
    })

    if (tokens.length === 0) {
      return { success: 0, failed: 0, invalidTokensRemoved: 0 }
    }

    return this.sendToTokens(
      tokens.map((t) => ({ id: t.id, token: t.token })),
      payload,
    )
  }

  /**
   * Send an FCM push notification to multiple users (all their devices).
   */
  async sendToUsers(
    userIds: string[],
    payload: FcmMessagePayload,
  ): Promise<FcmSendResult> {
    if (!this.enabled || !this.app) {
      return { success: 0, failed: 0, invalidTokensRemoved: 0 }
    }

    const tokens = await this.prisma.fcmToken.findMany({
      where: { userId: { in: userIds } },
      select: { id: true, token: true },
    })

    if (tokens.length === 0) {
      return { success: 0, failed: 0, invalidTokensRemoved: 0 }
    }

    return this.sendToTokens(tokens, payload)
  }

  /**
   * Register or update an FCM token for a user.
   */
  async registerToken(
    userId: string,
    token: string,
    deviceId?: string,
    platform?: string,
  ) {
    return this.prisma.fcmToken.upsert({
      where: {
        userId_token: { userId, token },
      },
      create: {
        userId,
        token,
        deviceId: deviceId ?? null,
        platform: platform ?? null,
      },
      update: {
        deviceId: deviceId ?? undefined,
        platform: platform ?? undefined,
      },
    })
  }

  /**
   * Remove an FCM token (e.g., on logout).
   */
  async removeToken(userId: string, token?: string) {
    if (!token) {
      const result = await this.prisma.fcmToken.deleteMany({
        where: { userId },
      })
      return { removed: result.count }
    }

    const result = await this.prisma.fcmToken.deleteMany({
      where: { userId, token },
    })
    return { removed: result.count }
  }

  /**
   * Send FCM message to a list of tokens, handling batch limits and invalid token cleanup.
   */
  private async sendToTokens(
    tokenRecords: Array<{ id: string; token: string }>,
    payload: FcmMessagePayload,
  ): Promise<FcmSendResult> {
    const messaging = firebaseAdmin.messaging(this.app!)
    let success = 0
    let failed = 0
    const invalidTokenIds: string[] = []

    // FCM multicast supports up to 500 tokens per call
    const BATCH_SIZE = 500

    for (let i = 0; i < tokenRecords.length; i += BATCH_SIZE) {
      const batch = tokenRecords.slice(i, i + BATCH_SIZE)
      const tokenStrings = batch.map((t) => t.token)

      const message: firebaseAdmin.messaging.MulticastMessage = {
        tokens: tokenStrings,
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: payload.data ?? {},
        webpush: payload.clickAction
          ? {
              notification: {
                icon: payload.icon ?? "/icon-192x192.png",
                click_action: payload.clickAction,
              },
            }
          : undefined,
        android: {
          priority: "high",
        },
        apns: {
          payload: {
            aps: {
              sound: "default",
              badge: 1,
            },
          },
        },
      }

      try {
        const response = await messaging.sendEachForMulticast(message)

        success += response.successCount
        failed += response.failureCount

        // Clean up invalid tokens
        if (response.failureCount > 0) {
          const failedTokens = response.responses
            .map((resp, idx) => {
              if (!resp.success && resp.error) {
                const errorCode = resp.error.code
                if (
                  errorCode === "messaging/invalid-registration-token" ||
                  errorCode === "messaging/registration-token-not-registered"
                ) {
                  return batch[idx]
                }
              }
              return null
            })
            .filter(
              (item): item is { id: string; token: string } => item !== null,
            )

          for (const invalidToken of failedTokens) {
            invalidTokenIds.push(invalidToken.id)
          }
        }
      } catch (error) {
        this.logger.error(
          `FCM multicast send failed: ${(error as Error).message}`,
        )
        failed += batch.length
      }
    }

    // Remove invalid tokens from DB
    if (invalidTokenIds.length > 0) {
      await this.prisma.fcmToken.deleteMany({
        where: { id: { in: invalidTokenIds } },
      })
      this.logger.log(`Removed ${invalidTokenIds.length} invalid FCM tokens`)
    }

    return {
      success,
      failed,
      invalidTokensRemoved: invalidTokenIds.length,
    }
  }
}
