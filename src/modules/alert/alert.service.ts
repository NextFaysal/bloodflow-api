import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common"
import {
  AlertChannel,
  AlertStatus,
  BloodGroup,
  BloodRequestStatus,
  NotificationType,
  Prisma,
  UrgencyLevel,
  UserRole,
} from "@prisma/client"
import { PrismaService } from "../../common/prisma/prisma.service"
import { RealtimeService } from "../../common/realtime/realtime.service"
import { AuthUser } from "../auth/types/auth-user.type"
import { GuardianService } from "../guardian/guardian.service"
import { SmsService } from "../sms/sms.service"

type DispatchTier = "tier1" | "tier2" | "tier3"

type DispatchOptions = {
  force?: boolean
  tier?: DispatchTier
}

type RecipientChannel = {
  userId: string
  channel: AlertChannel
  distanceMeters?: number
}

type GeoRecipientQueryRow = {
  userId: string
  distanceMeters: number
}

const TIER1_RADIUS_METERS = 5_000
const TIER2_RADIUS_METERS = 10_000
const TIER3_RADIUS_METERS = 20_000
const MAX_RECIPIENTS = 200
const EARTH_RADIUS_METERS = 6_371_000

function haversineDistanceSql(
  longitudeColumn: Prisma.Sql,
  latitudeColumn: Prisma.Sql,
  longitude: number,
  latitude: number,
): Prisma.Sql {
  return Prisma.sql`
    ${EARTH_RADIUS_METERS} * 2 * ASIN(SQRT(
      POWER(SIN(RADIANS((${latitude} - ${latitudeColumn}) / 2)), 2) +
      COS(RADIANS(${latitude})) * COS(RADIANS(${latitudeColumn})) *
      POWER(SIN(RADIANS((${longitude} - ${longitudeColumn}) / 2)), 2)
    ))
  `
}

@Injectable()
export class AlertService {
  private readonly logger = new Logger(AlertService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly guardianService: GuardianService,
    private readonly realtimeService: RealtimeService,
    private readonly smsService: SmsService,
  ) {}

  async dispatchForRequest(
    requestId: string,
    actor: AuthUser,
    options: DispatchOptions = {},
  ) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      include: {
        creator: {
          select: {
            id: true,
            profile: {
              select: {
                district: true,
              },
            },
          },
        },
      },
    })

    if (!request) {
      throw new NotFoundException("Blood request not found.")
    }

    this.assertCanDispatch(actor, request.creatorId)

    if (
      request.status === BloodRequestStatus.FULFILLED ||
      request.status === BloodRequestStatus.CANCELLED ||
      request.status === BloodRequestStatus.EXPIRED
    ) {
      throw new BadRequestException(
        `Cannot dispatch alerts for request in ${request.status} status.`,
      )
    }

    const tier = options.tier ?? "tier1"
    const radiusMeters =
      tier === "tier1"
        ? TIER1_RADIUS_METERS
        : tier === "tier2"
          ? TIER2_RADIUS_METERS
          : TIER3_RADIUS_METERS

    if (tier === "tier1" && request.tier1AlertSent && !options.force) {
      throw new BadRequestException(
        "Tier 1 alert already dispatched. Use force=true or tier=tier2.",
      )
    }

    if (tier === "tier2" && request.tier2AlertSent && !options.force) {
      throw new BadRequestException(
        "Tier 2 alert already dispatched. Use force=true or tier=tier3.",
      )
    }

    if (tier === "tier3" && request.tier3AlertSent && !options.force) {
      throw new BadRequestException(
        "Tier 3 alert already dispatched. Use force=true to dispatch again.",
      )
    }

    const district = request.creator.profile?.district

    const geoRecipients = await this.findGeoRecipients(
      request.creatorId,
      request.blood,
      request.latitude,
      request.longitude,
      radiusMeters,
    )

    const recipientsByUserId = new Map<string, RecipientChannel>()
    for (const recipient of geoRecipients) {
      recipientsByUserId.set(recipient.userId, {
        userId: recipient.userId,
        distanceMeters: recipient.distanceMeters,
        channel: AlertChannel.IN_APP,
      })
    }

    // Fallback if geo records are absent: district-based in-app targeting.
    if (recipientsByUserId.size === 0 && district) {
      const fallbackDonors = await this.findDistrictFallbackDonors(
        request.creatorId,
        request.blood,
        district,
      )

      for (const donor of fallbackDonors) {
        recipientsByUserId.set(donor.userId, {
          userId: donor.userId,
          channel: AlertChannel.IN_APP,
        })
      }
    }

    if (request.isRareGroup && district) {
      const guardians = await this.guardianService.getGuardiansForRequest(
        request.blood,
        district,
      )

      for (const guardian of guardians) {
        if (guardian.user.id === request.creatorId) {
          continue
        }

        if (!recipientsByUserId.has(guardian.user.id)) {
          recipientsByUserId.set(guardian.user.id, {
            userId: guardian.user.id,
            channel: AlertChannel.GUARDIAN_ALERT,
          })
        }
      }
    }

    const recipients = Array.from(recipientsByUserId.values())

    const title = `${request.blood} needed (${tier.toUpperCase()}): ${request.title}`
    const body = `Urgency: ${request.urgencyLevel}. Hospital: ${request.hospitalName}. Radius: ${Math.round(
      radiusMeters / 1000,
    )}km.`

    const logs: Prisma.AlertLogCreateManyInput[] = recipients.map(
      (recipient) => ({
        requestId: request.id,
        recipientId: recipient.userId,
        channel: recipient.channel,
        status: AlertStatus.SENT,
        message: body,
        metadata: {
          title,
          requestId: request.id,
          tier,
          radiusMeters,
          distanceMeters: recipient.distanceMeters ?? null,
        } as Prisma.InputJsonValue,
      }),
    )

    if (recipients.length === 0) {
      logs.push({
        requestId: request.id,
        recipientId: null,
        channel: AlertChannel.IN_APP,
        status: AlertStatus.SKIPPED,
        message: "No matching active donors found for this request.",
        metadata: {
          reason: "NO_MATCHING_DONORS",
          tier,
          radiusMeters,
        } as Prisma.InputJsonValue,
      })
    }

    const nextTierScheduleAt =
      tier === "tier1" ? new Date(Date.now() + 15 * 60 * 1000) : null

    await this.prisma.$transaction(async (tx) => {
      if (recipients.length > 0) {
        await tx.notification.createMany({
          data: recipients.map((recipient) => ({
            userId: recipient.userId,
            title,
            body,
            type: NotificationType.BLOOD_REQUEST,
            data: {
              requestId: request.id,
              channel: recipient.channel,
              tier,
              radiusMeters,
              distanceMeters: recipient.distanceMeters ?? null,
            } as Prisma.InputJsonValue,
          })),
        })
      }

      await tx.alertLog.createMany({
        data: logs,
      })

      await tx.bloodRequest.update({
        where: { id: request.id },
        data: {
          tier1AlertSent: tier === "tier1" ? true : request.tier1AlertSent,
          tier2AlertSent: tier === "tier2" ? true : request.tier2AlertSent,
          tier3AlertSent: tier === "tier3" ? true : request.tier3AlertSent,
          tier2ScheduledAt:
            tier === "tier1"
              ? (request.tier2ScheduledAt ?? nextTierScheduleAt)
              : request.tier2ScheduledAt,
          tier3ScheduledAt:
            tier === "tier2"
              ? (request.tier3ScheduledAt ?? nextTierScheduleAt)
              : request.tier3ScheduledAt,
          guardianAlertSent: request.isRareGroup
            ? recipients.some(
                (item) => item.channel === AlertChannel.GUARDIAN_ALERT,
              )
            : request.guardianAlertSent,
        },
      })
    })

    const inAppCount = recipients.filter(
      (item) => item.channel === AlertChannel.IN_APP,
    ).length
    const guardianCount = recipients.filter(
      (item) => item.channel === AlertChannel.GUARDIAN_ALERT,
    ).length

    // ── SMS dispatch for CRITICAL / URGENT requests ──────────────────
    let smsCount = 0
    let smsFailed = 0

    const shouldSendSms =
      recipients.length > 0 &&
      (request.urgencyLevel === UrgencyLevel.CRITICAL ||
        request.urgencyLevel === UrgencyLevel.URGENT)

    if (shouldSendSms) {
      const recipientIds = recipients.map((r) => r.userId)
      const phoneMap =
        await this.smsService.getPhoneNumbersForUsers(recipientIds)

      const smsRecipients: string[] = []
      const smsUserIdToPhone = new Map<string, string>()

      for (const recipient of recipients) {
        const phone = phoneMap.get(recipient.userId)
        if (phone) {
          smsRecipients.push(phone)
          smsUserIdToPhone.set(recipient.userId, phone)
        }
      }

      if (smsRecipients.length > 0) {
        const smsMessage = this.buildSmsMessage(request, tier)

        // Fire-and-forget SMS dispatch – don't block the response
        this.smsService
          .sendBulk(smsRecipients, smsMessage)
          .then((smsResult) => {
            smsCount = smsResult.sent
            smsFailed = smsResult.failed

            this.logger.log(
              `SMS dispatch for request ${request.id}: ${smsResult.sent} sent, ${smsResult.failed} failed`,
            )

            // Log SMS results as AlertLog entries
            const smsLogs: Prisma.AlertLogCreateManyInput[] =
              smsResult.results.map((r) => ({
                requestId: request.id,
                recipientId:
                  [...smsUserIdToPhone.entries()].find(
                    ([_, p]) => p === r.phone,
                  )?.[0] ?? null,
                channel: AlertChannel.SMS,
                status: r.success ? AlertStatus.SENT : AlertStatus.FAILED,
                message: smsMessage,
                metadata: {
                  phone: r.phone,
                  messageId: r.messageId ?? null,
                  error: r.error ?? null,
                  tier,
                  urgencyLevel: request.urgencyLevel,
                } as Prisma.InputJsonValue,
              }))

            if (smsLogs.length > 0) {
              this.prisma.alertLog
                .createMany({ data: smsLogs })
                .catch((err) =>
                  this.logger.warn(
                    `Failed to write SMS alert logs: ${(err as Error).message}`,
                  ),
                )
            }
          })
          .catch((err) =>
            this.logger.error(
              `SMS bulk dispatch failed for request ${request.id}: ${(err as Error).message}`,
            ),
          )

        // Optimistic count for the synchronous response
        smsCount = smsRecipients.length
      }
    }

    const result = {
      requestId: request.id,
      tier,
      radiusMeters,
      dispatched: recipients.length,
      inAppCount,
      guardianCount,
      smsCount,
      smsFailed,
      skipped: recipients.length === 0,
      force: Boolean(options.force),
    }

    this.realtimeService.emitToRequest(request.id, "request.alert.dispatched", {
      ...result,
      at: new Date().toISOString(),
    })
    this.realtimeService.emitToUser(
      request.creatorId,
      "request.alert.dispatched",
      {
        ...result,
        at: new Date().toISOString(),
      },
    )

    return result
  }

  /**
   * Build a concise SMS message for a blood request alert.
   * Keeps messages under 160 chars for single-SMS delivery where possible.
   */
  private buildSmsMessage(
    request: {
      blood: BloodGroup
      title: string
      urgencyLevel: string
      hospitalName: string
    },
    tier: DispatchTier,
  ): string {
    const urgencyLabel =
      request.urgencyLevel === UrgencyLevel.CRITICAL
        ? "🚨 CRITICAL"
        : "⚡ URGENT"

    const shortTitle =
      request.title.length > 30
        ? request.title.substring(0, 27) + "…"
        : request.title

    const message = `${urgencyLabel} ${request.blood} blood needed! "${shortTitle}" at ${request.hospitalName}. Tier ${tier.endsWith("1") ? "1" : tier.endsWith("2") ? "2" : "3"} alert. Reply YES to help. -BloodFlow`

    // Truncate to 160 chars max for SMS compatibility
    return message.length > 160 ? message.substring(0, 157) + "…" : message
  }

  async listLogs(requestId: string, actor: AuthUser, page = 1, limit = 20) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        creatorId: true,
      },
    })

    if (!request) {
      throw new NotFoundException("Blood request not found.")
    }

    this.assertCanDispatch(actor, request.creatorId)

    const skip = (page - 1) * limit

    const [data, total] = await Promise.all([
      this.prisma.alertLog.findMany({
        where: { requestId },
        skip,
        take: limit,
        orderBy: { sentAt: "desc" },
        include: {
          recipient: {
            select: {
              id: true,
              slug: true,
              blood: true,
              profile: {
                select: {
                  name: true,
                  district: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.alertLog.count({
        where: { requestId },
      }),
    ])

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  private async findGeoRecipients(
    creatorId: string,
    bloodGroup: BloodGroup,
    requestLatitude: number,
    requestLongitude: number,
    radiusMeters: number,
  ): Promise<Array<{ userId: string; distanceMeters: number }>> {
    try {
      const distanceSql = haversineDistanceSql(
        Prisma.raw('ul."longitude"'),
        Prisma.raw('ul."latitude"'),
        requestLongitude,
        requestLatitude,
      )

      const rows = await this.prisma.$queryRaw<
        GeoRecipientQueryRow[]
      >(Prisma.sql`
        SELECT
          ul."userId" AS "userId",
          ${distanceSql}::double precision AS "distanceMeters"
        FROM "UserLocation" ul
        JOIN "User" u
          ON u."id" = ul."userId"
        JOIN "UserProfile" up
          ON up."userId" = u."id"
        WHERE
          u."id" <> ${creatorId}
          AND u."role" = CAST(${UserRole.DONOR} AS "UserRole")
          AND u."isActive" = true
          AND u."isBanned" = false
          AND u."blood" = CAST(${bloodGroup} AS "BloodGroup")
          AND up."isAvailable" = true
          AND ${distanceSql} <= ${radiusMeters}
        ORDER BY "distanceMeters" ASC
        LIMIT ${MAX_RECIPIENTS}
      `)

      return rows.map((row) => ({
        userId: row.userId,
        distanceMeters: Number(row.distanceMeters),
      }))
    } catch (error) {
      this.logger.warn(
        `PostGIS geo query failed; using fallback distance calc. ${(error as Error).message}`,
      )
      return this.findGeoRecipientsFallback(
        creatorId,
        bloodGroup,
        requestLatitude,
        requestLongitude,
        radiusMeters,
      )
    }
  }

  private async findGeoRecipientsFallback(
    creatorId: string,
    bloodGroup: BloodGroup,
    requestLatitude: number,
    requestLongitude: number,
    radiusMeters: number,
  ): Promise<Array<{ userId: string; distanceMeters: number }>> {
    const rows = await this.prisma.userLocation.findMany({
      where: {
        userId: {
          not: creatorId,
        },
        user: {
          role: UserRole.DONOR,
          isActive: true,
          isBanned: false,
          blood: bloodGroup,
          profile: {
            isAvailable: true,
          },
        },
      },
      select: {
        userId: true,
        latitude: true,
        longitude: true,
      },
      take: 1_000,
    })

    return rows
      .map((row) => ({
        userId: row.userId,
        distanceMeters: this.haversineMeters(
          requestLatitude,
          requestLongitude,
          row.latitude,
          row.longitude,
        ),
      }))
      .filter((row) => row.distanceMeters <= radiusMeters)
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, MAX_RECIPIENTS)
  }

  private async findDistrictFallbackDonors(
    creatorId: string,
    bloodGroup: BloodGroup,
    district: string,
  ): Promise<Array<{ userId: string }>> {
    const donors = await this.prisma.user.findMany({
      where: {
        id: { not: creatorId },
        role: UserRole.DONOR,
        isActive: true,
        isBanned: false,
        blood: bloodGroup,
        profile: {
          isAvailable: true,
          district,
        },
      },
      select: {
        id: true,
      },
      take: MAX_RECIPIENTS,
    })

    return donors.map((donor) => ({ userId: donor.id }))
  }

  private haversineMeters(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const toRad = (value: number) => (value * Math.PI) / 180
    const earthRadius = 6_371_000

    const dLat = toRad(lat2 - lat1)
    const dLon = toRad(lon2 - lon1)
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) *
        Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2)
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))

    return earthRadius * c
  }

  private assertCanDispatch(actor: AuthUser, creatorId: string) {
    if (actor.sub === creatorId || this.isAdmin(actor.role)) {
      return
    }

    throw new ForbiddenException(
      "You can dispatch alerts only for your own request or as an admin.",
    )
  }

  private isAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    )
  }
}
