import { Injectable, Logger, NotFoundException } from "@nestjs/common"
import { NotificationType, Prisma } from "@prisma/client"
import { ConfigService } from "@nestjs/config"
import webPush, { type PushSubscription } from "web-push"
import { RealtimeService } from "../../common/realtime/realtime.service"
import { PrismaService } from "../../common/prisma/prisma.service"
import { SavePushSubscriptionDto } from "./dto/push-subscription.dto"
import { FcmService } from "./fcm.service"

@Injectable()
export class NotificationService {
  private readonly vapidPublicKey: string
  private readonly vapidPrivateKey: string
  private readonly vapidSubject: string
  private readonly logger = new Logger(NotificationService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtimeService: RealtimeService,
    private readonly configService: ConfigService,
    private readonly fcmService: FcmService,
  ) {
    const configuredPublicKey =
      this.configService.get<string>("VAPID_PUBLIC_KEY")
    const configuredPrivateKey =
      this.configService.get<string>("VAPID_PRIVATE_KEY")
    const fallbackKeys =
      configuredPublicKey && configuredPrivateKey
        ? null
        : webPush.generateVAPIDKeys()

    this.vapidPublicKey = configuredPublicKey ?? fallbackKeys!.publicKey
    this.vapidPrivateKey = configuredPrivateKey ?? fallbackKeys!.privateKey
    this.vapidSubject =
      this.configService.get<string>("VAPID_SUBJECT") ??
      "mailto:admin@bloodflow.local"

    webPush.setVapidDetails(
      this.vapidSubject,
      this.vapidPublicKey,
      this.vapidPrivateKey,
    )
  }

  async create(data: {
    userId: string
    title: string
    body: string
    type?: NotificationType
    data?: Record<string, any>
  }) {
    const created = await this.prisma.notification.create({
      data: {
        userId: data.userId,
        title: data.title,
        body: data.body,
        type: data.type ?? NotificationType.SYSTEM,
        data: data.data as Prisma.InputJsonValue,
      },
    })

    this.realtimeService.emitToUser(
      created.userId,
      "notification.created",
      created,
    )
    void this.sendPushToUser(created.userId, {
      id: created.id,
      title: created.title,
      body: created.body,
      type: created.type,
      data: created.data,
      createdAt: created.createdAt,
    })
    // Also send via FCM if available
    void this.fcmService.sendToUser(created.userId, {
      title: created.title,
      body: created.body,
      clickAction: this.resolveNotificationUrl(
        created.data as Record<string, unknown> | null,
      ),
      data: this.extractFcmData(
        created.data as Record<string, unknown> | null,
        created.id,
        created.type,
      ),
    })
    return created
  }

  async createMany(
    notifications: {
      userId: string
      title: string
      body: string
      type?: NotificationType
      data?: Record<string, any>
    }[],
  ) {
    const result = await this.prisma.notification.createMany({
      data: notifications.map((n) => ({
        userId: n.userId,
        title: n.title,
        body: n.body,
        type: n.type ?? NotificationType.SYSTEM,
        data: n.data as Prisma.InputJsonValue,
      })),
    })

    const perUserCounts = new Map<string, number>()
    for (const notification of notifications) {
      const current = perUserCounts.get(notification.userId) ?? 0
      perUserCounts.set(notification.userId, current + 1)
    }

    for (const [userId, count] of perUserCounts.entries()) {
      this.realtimeService.emitToUser(userId, "notification.bulk_created", {
        count,
      })
    }

    for (const notification of notifications) {
      void this.sendPushToUser(notification.userId, {
        title: notification.title,
        body: notification.body,
        type: notification.type ?? NotificationType.SYSTEM,
        data: notification.data ?? null,
        createdAt: new Date(),
      })
    }

    // Send via FCM to all unique users in the batch
    const uniqueUserIds = [...new Set(notifications.map((n) => n.userId))]
    for (const notification of notifications) {
      void this.fcmService.sendToUser(notification.userId, {
        title: notification.title,
        body: notification.body,
        clickAction: this.resolveNotificationUrl(notification.data as Record<string, unknown> | null),
        data: this.extractFcmData(
          notification.data as Record<string, unknown> | null,
          'bulk',
          notification.type ?? NotificationType.SYSTEM,
        ),
      })
    }

    return result
  }

  getPushPublicKey() {
    return {
      publicKey: this.vapidPublicKey,
    }
  }

  async savePushSubscription(userId: string, dto: SavePushSubscriptionDto) {
    return this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      create: {
        userId,
        endpoint: dto.endpoint,
        p256dh: dto.keys.p256dh,
        auth: dto.keys.auth,
        userAgent: dto.userAgent,
      },
      update: {
        userId,
        p256dh: dto.keys.p256dh,
        auth: dto.keys.auth,
        userAgent: dto.userAgent,
      },
      select: {
        id: true,
        endpoint: true,
        updatedAt: true,
      },
    })
  }

  async removePushSubscription(userId: string, endpoint?: string) {
    if (!endpoint) {
      const result = await this.prisma.pushSubscription.deleteMany({
        where: { userId },
      })
      return { removed: result.count }
    }

    const result = await this.prisma.pushSubscription.deleteMany({
      where: { userId, endpoint },
    })
    return { removed: result.count }
  }

  async listForUser(userId: string, page = 1, limit = 20, unreadOnly = false) {
    const skip = (page - 1) * limit

    const where: Prisma.NotificationWhereInput = {
      userId,
      isRead: unreadOnly ? false : undefined,
    }

    const [notifications, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({
        where: { userId, isRead: false },
      }),
    ])

    return {
      data: notifications,
      unreadCount,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  async markAsRead(id: string, userId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id, userId },
    })

    if (!notification) {
      throw new NotFoundException("Notification not found.")
    }

    const updated = await this.prisma.notification.update({
      where: { id },
      data: { isRead: true },
    })

    this.realtimeService.emitToUser(userId, "notification.read", {
      id: updated.id,
      isRead: true,
    })

    return updated
  }

  async markAllAsRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    })

    this.realtimeService.emitToUser(userId, "notification.read_all", {
      markedAsRead: result.count,
    })

    return { markedAsRead: result.count }
  }

  async deleteNotification(id: string, userId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id, userId },
    })

    if (!notification) {
      throw new NotFoundException("Notification not found.")
    }

    await this.prisma.notification.delete({ where: { id } })
    this.realtimeService.emitToUser(userId, "notification.deleted", { id })
    return { id, deleted: true }
  }

  private async sendPushToUser(
    userId: string,
    notification: {
      id?: string
      title: string
      body: string
      type: NotificationType
      data?: Prisma.JsonValue | Record<string, any> | null
      createdAt: Date
    },
  ) {
    const subscriptions = await this.prisma.pushSubscription.findMany({
      where: { userId },
    })

    if (subscriptions.length === 0) {
      return
    }

    const payload = JSON.stringify({
      id: notification.id,
      title: notification.title,
      body: notification.body,
      type: notification.type,
      data: notification.data ?? null,
      createdAt: notification.createdAt,
      url: this.resolveNotificationUrl(notification.data),
    })

    await Promise.all(
      subscriptions.map(async (subscription) => {
        const pushSubscription: PushSubscription = {
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.p256dh,
            auth: subscription.auth,
          },
        }

        try {
          await webPush.sendNotification(pushSubscription, payload)
        } catch (error) {
          const statusCode = (error as { statusCode?: number }).statusCode
          if (statusCode === 404 || statusCode === 410) {
            await this.prisma.pushSubscription.delete({
              where: { id: subscription.id },
            })
          }
        }
      }),
    )
  }

  private resolveNotificationUrl(
    data?: Prisma.JsonValue | Record<string, any> | null,
  ): string {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return "/"
    }

    const action = (data as Record<string, unknown>).action
    const conversationId = (data as Record<string, unknown>).conversationId
    const requestId = (data as Record<string, unknown>).requestId

    if (
      action === "OPEN_BLOOD_REQUEST_CHAT" &&
      typeof conversationId === "string"
    ) {
      return `/social/messages?conversationId=${encodeURIComponent(conversationId)}`
    }

    if (typeof requestId === "string") {
      return `/requests/${encodeURIComponent(requestId)}`
    }

    return "/"
  }

  private extractFcmData(
    data: Record<string, unknown> | null,
    notificationId: string,
    type: NotificationType,
  ): Record<string, string> {
    const fcmData: Record<string, string> = {
      notificationId,
      type,
    }

    if (data && typeof data === "object" && !Array.isArray(data)) {
      for (const [key, value] of Object.entries(data)) {
        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          fcmData[key] = String(value)
        }
      }
    }

    fcmData.url = this.resolveNotificationUrl(
      data as Record<string, unknown> | null,
    )

    return fcmData
  }
}
