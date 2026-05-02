import { Injectable, Logger, NotFoundException } from "@nestjs/common"
import {
  BloodGroup,
  BloodRequestStatus,
  DonorStatus,
  EligibilityResult,
  Prisma,
  UserRole,
} from "@prisma/client"
import { PrismaService } from "../../common/prisma/prisma.service"

// ── Blood compatibility matrix ──────────────────────────────────────
// Can a donor with `donorGroup` donate to a recipient with `recipientGroup`?
const COMPATIBILITY_MATRIX: Record<BloodGroup, BloodGroup[]> = {
  [BloodGroup.O_POS]: [
    BloodGroup.O_POS,
    BloodGroup.A_POS,
    BloodGroup.B_POS,
    BloodGroup.AB_POS,
  ],
  [BloodGroup.O_NEG]: [
    BloodGroup.O_NEG,
    BloodGroup.O_POS,
    BloodGroup.A_NEG,
    BloodGroup.A_POS,
    BloodGroup.B_NEG,
    BloodGroup.B_POS,
    BloodGroup.AB_NEG,
    BloodGroup.AB_POS,
  ],
  [BloodGroup.A_POS]: [BloodGroup.A_POS, BloodGroup.AB_POS],
  [BloodGroup.A_NEG]: [
    BloodGroup.A_NEG,
    BloodGroup.A_POS,
    BloodGroup.AB_NEG,
    BloodGroup.AB_POS,
  ],
  [BloodGroup.B_POS]: [BloodGroup.B_POS, BloodGroup.AB_POS],
  [BloodGroup.B_NEG]: [
    BloodGroup.B_NEG,
    BloodGroup.B_POS,
    BloodGroup.AB_NEG,
    BloodGroup.AB_POS,
  ],
  [BloodGroup.AB_POS]: [BloodGroup.AB_POS],
  [BloodGroup.AB_NEG]: [BloodGroup.AB_NEG, BloodGroup.AB_POS],
}

const MIN_DONATION_INTERVAL_DAYS = 90
const EARTH_RADIUS_METERS = 6_371_000
const MAX_RESULTS = 200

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

export type CompatibilityLevel = "EXACT" | "COMPATIBLE"

export interface MatchedDonor {
  userId: string
  slug: string
  blood: BloodGroup
  compatibility: CompatibilityLevel
  distanceMeters: number | null
  name: string | null
  district: string | null
  lastDonateDate: Date | null
  totalDonated: number
  isAvailable: boolean
  score: number
}

export interface DonorMatchResult {
  requestId: string
  blood: BloodGroup
  compatibleBloodGroups: BloodGroup[]
  totalMatches: number
  exactMatches: number
  compatibleMatches: number
  donors: MatchedDonor[]
}

@Injectable()
export class DonorMatchingService {
  private readonly logger = new Logger(DonorMatchingService.name)

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Find and rank matching donors for a blood request.
   * Uses PostGIS geo queries when available, falls back to district-based matching.
   */
  async findMatchingDonors(
    requestId: string,
    options: {
      radiusMeters?: number
      limit?: number
      includeCompatible?: boolean
    } = {},
  ): Promise<DonorMatchResult> {
    const {
      radiusMeters = 20_000,
      limit = MAX_RESULTS,
      includeCompatible = true,
    } = options

    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        blood: true,
        latitude: true,
        longitude: true,
        status: true,
        creatorId: true,
        creator: {
          select: {
            profile: { select: { district: true } },
          },
        },
      },
    })

    if (!request) {
      throw new NotFoundException("Blood request not found.")
    }

    if (
      request.status === BloodRequestStatus.FULFILLED ||
      request.status === BloodRequestStatus.CANCELLED ||
      request.status === BloodRequestStatus.EXPIRED
    ) {
      return {
        requestId: request.id,
        blood: request.blood,
        compatibleBloodGroups: this.getCompatibleDonorGroups(request.blood),
        totalMatches: 0,
        exactMatches: 0,
        compatibleMatches: 0,
        donors: [],
      }
    }

    const donorGroups = includeCompatible
      ? this.getCompatibleDonorGroups(request.blood)
      : [request.blood]

    let donors: MatchedDonor[]

    if (request.latitude && request.longitude) {
      donors = await this.findGeoMatchedDonors(
        request.creatorId,
        request.blood,
        donorGroups,
        request.latitude,
        request.longitude,
        radiusMeters,
        limit,
      )
    } else {
      const district = request.creator?.profile?.district
      donors = await this.findDistrictMatchedDonors(
        request.creatorId,
        request.blood,
        donorGroups,
        district,
        limit,
      )
    }

    const exactMatches = donors.filter(
      (d) => d.compatibility === "EXACT",
    ).length
    const compatibleMatches = donors.filter(
      (d) => d.compatibility === "COMPATIBLE",
    ).length

    return {
      requestId: request.id,
      blood: request.blood,
      compatibleBloodGroups: donorGroups,
      totalMatches: donors.length,
      exactMatches,
      compatibleMatches,
      donors,
    }
  }

  /**
   * Get the list of blood groups that can donate to the recipient group.
   */
  getCompatibleDonorGroups(recipientGroup: BloodGroup): BloodGroup[] {
    const allGroups = Object.values(BloodGroup)
    return allGroups.filter((donorGroup) =>
      COMPATIBILITY_MATRIX[donorGroup].includes(recipientGroup),
    )
  }

  /**
   * Check if a specific donor blood group is compatible with a recipient blood group.
   */
  isCompatible(
    donorGroup: BloodGroup,
    recipientGroup: BloodGroup,
  ): CompatibilityLevel {
    if (donorGroup === recipientGroup) return "EXACT"
    if (COMPATIBILITY_MATRIX[donorGroup].includes(recipientGroup))
      return "COMPATIBLE"
    return null as never // Not compatible
  }

  /**
   * Geo-based donor matching using PostGIS.
   */
  private async findGeoMatchedDonors(
    creatorId: string,
    recipientBlood: BloodGroup,
    donorGroups: BloodGroup[],
    latitude: number,
    longitude: number,
    radiusMeters: number,
    limit: number,
  ): Promise<MatchedDonor[]> {
    try {
      const distanceSql = haversineDistanceSql(
        Prisma.raw('ul."longitude"'),
        Prisma.raw('ul."latitude"'),
        longitude,
        latitude,
      )

      const rows = await this.prisma.$queryRaw<
        Array<{
          userId: string
          slug: string
          blood: BloodGroup
          distanceMeters: number
          name: string | null
          district: string | null
          lastDonateDate: Date | null
          totalDonated: number
          isAvailable: boolean
          latestEligibility: string | null
        }>
      >(Prisma.sql`
        SELECT
          u."id" AS "userId",
          u."slug" AS "slug",
          u."blood" AS "blood",
          ${distanceSql}::double precision AS "distanceMeters",
          up."name" AS "name",
          up."district" AS "district",
          u."lastDonateDate" AS "lastDonateDate",
          up."totalDonated" AS "totalDonated",
          up."isAvailable" AS "isAvailable",
          (
            SELECT ec."result"
            FROM "EligibilityCheck" ec
            WHERE ec."userId" = u."id"
            ORDER BY ec."createdAt" DESC
            LIMIT 1
          ) AS "latestEligibility"
        FROM "UserLocation" ul
        JOIN "User" u ON u."id" = ul."userId"
        JOIN "UserProfile" up ON up."userId" = u."id"
        WHERE
          u."id" <> ${creatorId}
          AND u."role" = CAST(${UserRole.DONOR} AS "UserRole")
          AND u."isActive" = true
          AND u."isBanned" = false
          AND u."blood" IN (${Prisma.join(donorGroups)})
          AND up."isAvailable" = true
          AND (
            u."lastDonateDate" IS NULL
            OR u."lastDonateDate" < NOW() - INTERVAL '${Prisma.raw(`${MIN_DONATION_INTERVAL_DAYS} days`)}'
          )
          AND ${distanceSql} <= ${radiusMeters}
        ORDER BY "distanceMeters" ASC
        LIMIT ${limit}
      `)

      return rows
        .map((row): MatchedDonor | null => {
          const compatibility = this.isCompatible(row.blood, recipientBlood)
          if (!compatibility) return null

          // Filter out donors with INELIGIBLE_PERMANENT latest check
          if (
            row.latestEligibility === EligibilityResult.INELIGIBLE_PERMANENT
          ) {
            return null
          }

          return {
            userId: row.userId,
            slug: row.slug,
            blood: row.blood,
            compatibility,
            distanceMeters: Number(row.distanceMeters),
            name: row.name,
            district: row.district,
            lastDonateDate: row.lastDonateDate,
            totalDonated: row.totalDonated,
            isAvailable: row.isAvailable,
            score: this.calculateScore(
              compatibility,
              Number(row.distanceMeters),
              row.totalDonated,
              row.lastDonateDate,
            ),
          }
        })
        .filter((d): d is MatchedDonor => d !== null)
        .sort((a, b) => b.score - a.score)
    } catch (error) {
      this.logger.warn(
        `PostGIS geo query failed; using fallback. ${(error as Error).message}`,
      )
      return this.findDistrictMatchedDonors(
        creatorId,
        recipientBlood,
        donorGroups,
        null,
        limit,
      )
    }
  }

  /**
   * District-based donor matching (fallback when no geo data).
   */
  private async findDistrictMatchedDonors(
    creatorId: string,
    recipientBlood: BloodGroup,
    donorGroups: BloodGroup[],
    district: string | null | undefined,
    limit: number,
  ): Promise<MatchedDonor[]> {
    const where: Prisma.UserWhereInput = {
      id: { not: creatorId },
      role: UserRole.DONOR,
      isActive: true,
      isBanned: false,
      blood: { in: donorGroups },
      profile: {
        isAvailable: true,
        ...(district ? { district } : {}),
      },
      lastDonateDate: {
        or: [
          { equals: null },
          {
            lt: new Date(
              Date.now() - MIN_DONATION_INTERVAL_DAYS * 24 * 60 * 60 * 1000,
            ),
          },
        ],
      } as Prisma.DateTimeNullableFilter,
    }

    const donors = await this.prisma.user.findMany({
      where,
      select: {
        id: true,
        slug: true,
        blood: true,
        lastDonateDate: true,
        profile: {
          select: {
            name: true,
            district: true,
            totalDonated: true,
            isAvailable: true,
          },
        },
        location: {
          select: {
            latitude: true,
            longitude: true,
          },
        },
        eligibilityChecks: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { result: true },
        },
      },
      take: limit,
    })

    return donors
      .map((donor): MatchedDonor | null => {
        const compatibility = this.isCompatible(donor.blood, recipientBlood)
        if (!compatibility) return null

        // Filter out permanently ineligible
        const latestCheck = donor.eligibilityChecks[0]
        if (latestCheck?.result === EligibilityResult.INELIGIBLE_PERMANENT) {
          return null
        }

        return {
          userId: donor.id,
          slug: donor.slug,
          blood: donor.blood,
          compatibility,
          distanceMeters: null,
          name: donor.profile?.name ?? null,
          district: donor.profile?.district ?? null,
          lastDonateDate: donor.lastDonateDate,
          totalDonated: donor.profile?.totalDonated ?? 0,
          isAvailable: donor.profile?.isAvailable ?? true,
          score: this.calculateScore(
            compatibility,
            null,
            donor.profile?.totalDonated ?? 0,
            donor.lastDonateDate,
          ),
        }
      })
      .filter((d): d is MatchedDonor => d !== null)
      .sort((a, b) => b.score - a.score)
  }

  /**
   * Calculate a matching score for ranking donors.
   * Higher score = better match.
   *
   * Scoring breakdown (max ~100):
   * - Compatibility: EXACT=30, COMPATIBLE=15
   * - Distance: closer = higher (up to 25 points)
   * - Donation history: more donations = higher (up to 20 points)
   * - Recency: donated long ago or never = higher (up to 15 points)
   * - Availability: available = 10 points
   */
  private calculateScore(
    compatibility: CompatibilityLevel,
    distanceMeters: number | null,
    totalDonated: number,
    lastDonateDate: Date | null,
  ): number {
    let score = 0

    // Compatibility score
    score += compatibility === "EXACT" ? 30 : 15

    // Distance score (closer is better)
    if (distanceMeters !== null) {
      if (distanceMeters <= 2_000) score += 25
      else if (distanceMeters <= 5_000) score += 20
      else if (distanceMeters <= 10_000) score += 15
      else if (distanceMeters <= 15_000) score += 10
      else score += 5
    } else {
      score += 10 // Default for district-based (no distance)
    }

    // Donation history score (experienced donors are slightly preferred)
    if (totalDonated >= 10) score += 20
    else if (totalDonated >= 5) score += 15
    else if (totalDonated >= 2) score += 10
    else score += 5

    // Recency score (longer since last donation = more likely eligible)
    if (!lastDonateDate) {
      score += 15 // Never donated = full score
    } else {
      const daysSince = Math.floor(
        (Date.now() - new Date(lastDonateDate).getTime()) /
          (1000 * 60 * 60 * 24),
      )
      if (daysSince >= 180) score += 15
      else if (daysSince >= 120) score += 12
      else if (daysSince >= 90) score += 8
      else score += 0 // Should be filtered out, but just in case
    }

    return score
  }
}
