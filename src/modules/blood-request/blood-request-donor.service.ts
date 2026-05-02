import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common"
import {
  BadgeLevel,
  BloodRequestStatus,
  DonorStatus,
  MessageType,
  NotificationType,
  PointAction,
  Prisma,
  UserRole,
} from "@prisma/client"
import { PrismaService } from "../../common/prisma/prisma.service"
import { RealtimeService } from "../../common/realtime/realtime.service"
import { AuthUser } from "../auth/types/auth-user.type"
import { ConversationService } from "../conversation/conversation.service"
import { NotificationService } from "../notification/notification.service"
import { ShareAttributionService } from "../share/share.attribution.service"

const DONATION_POINTS = 500
const REFERRAL_DONATION_POINTS = 100
const FOLLOW_UP_DELAY_MS = 24 * 60 * 60 * 1000

function badgeLevelForPoints(points: number): BadgeLevel {
  if (points >= 5000) return BadgeLevel.LEGEND
  if (points >= 2000) return BadgeLevel.HERO
  if (points >= 500) return BadgeLevel.LIFE_SAVER
  return BadgeLevel.NONE
}

@Injectable()
export class BloodRequestDonorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtimeService: RealtimeService,
    private readonly shareAttributionService: ShareAttributionService,
    private readonly notificationService: NotificationService,
    private readonly conversationService: ConversationService,
  ) {}

  /**
   * Calculate distance in meters between two coordinates using Haversine formula
   */
  private haversineMeters(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number {
    const toRad = (value: number) => (value * Math.PI) / 180;
    const earthRadius = 6_371_000;

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) *
        Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return earthRadius * c;
  }

  /** Donor expresses interest in a blood request */
  async respondToRequest(requestId: string, donorId: string, eta?: number) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        title: true,
        blood: true,
        status: true,
        hospitalId: true,
        hospitalName: true,
        creatorId: true,
      },
    })

    if (!request) {
      throw new NotFoundException("Blood request not found.")
    }

    if (
      request.status !== BloodRequestStatus.PENDING &&
      request.status !== BloodRequestStatus.ACTIVE &&
      request.status !== BloodRequestStatus.MATCHED &&
      request.status !== BloodRequestStatus.CONFIRMED
    ) {
      throw new BadRequestException(
        "This request is no longer accepting donors.",
      )
    }

    if (request.status === BloodRequestStatus.PENDING && !request.hospitalId) {
      throw new BadRequestException(
        "This request is pending admin approval and is not public yet.",
      )
    }

    if (request.creatorId === donorId) {
      throw new BadRequestException("You cannot respond to your own request.")
    }

    // Check donor blood compatibility
    const donor = await this.prisma.user.findUnique({
      where: { id: donorId },
      select: {
        blood: true,
        slug: true,
        profile: {
          select: {
            name: true,
          },
        },
      },
    })

    if (!donor) {
      throw new NotFoundException("Donor not found.")
    }

    if (donor.blood !== request.blood) {
      throw new BadRequestException(
        `This request needs ${request.blood} blood. Your blood group is ${donor.blood}.`,
      )
    }

    // Check for duplicate participation
    const existing = await this.prisma.bloodRequestDonor.findUnique({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
    })

    if (existing) {
      throw new ConflictException("You have already responded to this request.")
    }

    let requestActivated = false
    // Activate the request if it's still pending
    if (request.status === BloodRequestStatus.PENDING && request.hospitalId) {
      await this.prisma.bloodRequest.update({
        where: { id: requestId },
        data: { status: BloodRequestStatus.ACTIVE },
      })
      requestActivated = true
    }

    const created = await this.prisma.bloodRequestDonor.create({
      data: {
        bloodRequestId: requestId,
        donorId,
        status: DonorStatus.INTERESTED,
        eta,
        agreedAt: new Date(),
      },
    })

    this.emitDonorStatusUpdate(requestId, {
      donorId,
      status: created.status,
      eta: created.eta,
      donatedAt: created.donatedAt,
      confirmedById: created.confirmedById,
      source: "DONOR_RESPONSE",
    })

    if (requestActivated) {
      this.emitRequestStatusChange(requestId, BloodRequestStatus.ACTIVE, {
        reason: "First donor response received.",
      })
    }

    await this.notificationService.create({
      userId: request.creatorId,
      type: NotificationType.BLOOD_REQUEST,
      title: "Donor wants to help",
      body: `${donor.profile?.name ?? donor.slug} accepted ${request.title}. Approve to open chat and share locations.`,
      data: {
        action: "APPROVE_DONOR_RESPONSE",
        requestId,
        donorId,
        participationId: created.id,
        hospitalName: request.hospitalName,
      },
    })

    return created
  }

  async approveDonorConnection(
    requestId: string,
    donorId: string,
    actor: AuthUser,
  ) {
    const participation = await this.prisma.bloodRequestDonor.findUnique({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
      include: {
        donor: {
          select: {
            id: true,
            slug: true,
            number: true,
            location: {
              select: {
                latitude: true,
                longitude: true,
                updatedAt: true,
              },
            },
            profile: {
              select: {
                name: true,
                division: true,
                district: true,
                thana: true,
              },
            },
          },
        },
        bloodRequest: {
          select: {
            id: true,
            title: true,
            creatorId: true,
            blood: true,
            quantity: true,
            contact: true,
            hospitalName: true,
            latitude: true,
            longitude: true,
            dateTime: true,
            status: true,
          },
        },
      },
    })

    if (!participation) {
      throw new NotFoundException("Donor participation not found.")
    }

    const isRequestCreator = actor.sub === participation.bloodRequest.creatorId
    const isAdminOrStaff = this.isAdminOrStaff(actor.role)

    if (!isRequestCreator && !isAdminOrStaff) {
      throw new ForbiddenException(
        "Only the requester or staff can approve this donor.",
      )
    }

    if (participation.status === DonorStatus.CANCELLED) {
      throw new BadRequestException(
        "Cancelled donor response cannot be approved.",
      )
    }

    if (participation.status === DonorStatus.DONATED) {
      throw new BadRequestException("This donation is already completed.")
    }

    const previousStatus = participation.status
    const updated = await this.prisma.bloodRequestDonor.update({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
      data: {
        status: DonorStatus.CONFIRMED,
        confirmedById: actor.sub,
      },
    })

    // Auto-transition request: ACTIVE → MATCHED when first donor is approved
    if (
      participation.bloodRequest.status === BloodRequestStatus.ACTIVE ||
      participation.bloodRequest.status === BloodRequestStatus.PENDING
    ) {
      await this.prisma.bloodRequest.update({
        where: { id: requestId },
        data: { status: BloodRequestStatus.MATCHED },
      })
      this.emitRequestStatusChange(requestId, BloodRequestStatus.MATCHED, {
        reason: "First donor approved. Request is now matched.",
      })
    }

    const conversation = await this.conversationService.createDirect(
      actor.sub,
      donorId,
      { skipTargetPreference: true },
    )

    if (previousStatus !== DonorStatus.CONFIRMED) {
      await this.createConnectionMessage({
        conversationId: conversation.id,
        senderId: actor.sub,
        request: participation.bloodRequest,
        donor: participation.donor,
      })
    }

    this.emitDonorStatusUpdate(requestId, {
      donorId,
      status: updated.status,
      eta: updated.eta,
      donatedAt: updated.donatedAt,
      confirmedById: updated.confirmedById,
      source: "REQUESTER_APPROVED_DONOR",
    })

    await this.notificationService.create({
      userId: donorId,
      type: NotificationType.BLOOD_REQUEST,
      title: "Requester approved your response",
      body: `You are now connected for ${participation.bloodRequest.title}. Open chat to coordinate donation and location.`,
      data: {
        action: "OPEN_BLOOD_REQUEST_CHAT",
        requestId,
        conversationId: conversation.id,
        hospitalName: participation.bloodRequest.hospitalName,
        requestLocation: {
          latitude: participation.bloodRequest.latitude,
          longitude: participation.bloodRequest.longitude,
        },
      },
    })

    return {
      participation: updated,
      conversation,
      requestLocation: {
        latitude: participation.bloodRequest.latitude,
        longitude: participation.bloodRequest.longitude,
        label: participation.bloodRequest.hospitalName,
      },
      donorLocation: participation.donor.location,
    }
  }

  /** Update donor status: INTERESTED → CONFIRMED → EN_ROUTE → DONATED */
  async updateDonorStatus(
    requestId: string,
    donorId: string,
    status: DonorStatus,
    actor: AuthUser,
    options?: {
      donationPostContent?: string
      donationMediaUrls?: string[]
    },
  ) {
    const participation = await this.prisma.bloodRequestDonor.findUnique({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
      include: {
        bloodRequest: {
          select: {
            id: true,
            creatorId: true,
            blood: true,
            quantity: true,
            status: true,
          },
        },
      },
    })

    if (!participation) {
      throw new NotFoundException("Donor participation not found.")
    }

    // Donors can update their own status; admins/staff can also update
    const isSelf = actor.sub === donorId
    const isRequestCreator = actor.sub === participation.bloodRequest.creatorId
    const isAdminOrStaff = this.isAdminOrStaff(actor.role)

    if (!isSelf && !isRequestCreator && !isAdminOrStaff) {
      throw new ForbiddenException("You cannot update this donor status.")
    }

    // DONATED status requires confirmation by request creator or admin/staff
    if (
      status === DonorStatus.DONATED &&
      isSelf &&
      !isRequestCreator &&
      !isAdminOrStaff
    ) {
      throw new ForbiddenException(
        "Donation confirmation requires the request creator or staff.",
      )
    }

    const updateData: Prisma.BloodRequestDonorUpdateInput = {
      status,
    }

    if (status === DonorStatus.DONATED) {
      updateData.donatedAt = new Date()
      updateData.confirmedBy = { connect: { id: actor.sub } }
    }

    const updated = await this.prisma.bloodRequestDonor.update({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
      data: updateData,
    })

    this.emitDonorStatusUpdate(requestId, {
      donorId,
      status: updated.status,
      eta: updated.eta,
      donatedAt: updated.donatedAt,
      confirmedById: updated.confirmedById,
      source: "DONOR_STATUS_UPDATE",
    })

    // Auto-transition request: MATCHED → CONFIRMED when a donor is en route
    if (
      status === DonorStatus.EN_ROUTE &&
      participation.bloodRequest.status === BloodRequestStatus.MATCHED
    ) {
      await this.prisma.bloodRequest.update({
        where: { id: requestId },
        data: { status: BloodRequestStatus.CONFIRMED },
      })
      this.emitRequestStatusChange(requestId, BloodRequestStatus.CONFIRMED, {
        reason: "Donor is en route to the hospital. Request confirmed.",
      })
    }

    // If status is DONATED, create donation history and award points
    if (status === DonorStatus.DONATED) {
      const donationResult = await this.recordDonation(
        requestId,
        donorId,
        actor.sub,
        participation.bloodRequest.blood,
        {
          donationPostContent: options?.donationPostContent,
          donationMediaUrls: options?.donationMediaUrls,
        },
      )
      await this.shareAttributionService.tryAttributeDonation(
        requestId,
        donorId,
      )

      if (donationResult.fulfilled) {
        this.emitRequestStatusChange(requestId, BloodRequestStatus.FULFILLED, {
          reason: "Required donation quantity reached.",
          donatedCount: donationResult.donatedCount,
          requiredQuantity: donationResult.requiredQuantity,
        })
      }
    }

    return updated
  }

  /** List donors for a blood request */
  async listDonors(requestId: string) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id: requestId },
      select: { id: true, latitude: true, longitude: true },
    })

    if (!request) {
      throw new NotFoundException("Blood request not found.")
    }

    const donors = await this.prisma.bloodRequestDonor.findMany({
      where: { bloodRequestId: requestId },
      include: {
        donor: {
          select: {
            id: true,
            slug: true,
            blood: true,
            profile: {
              select: {
                name: true,
                profileImage: true,
                division: true,
                district: true,
                thana: true,
              },
            },
            location: {
              select: {
                latitude: true,
                longitude: true,
                updatedAt: true,
              },
            },
          },
        },
      },
      orderBy: { agreedAt: "asc" },
    })

    // Calculate distance for each donor
    return donors.map((donor) => {
      let distanceMeters: number | null = null
      if (
        donor.donor.location?.latitude &&
        donor.donor.location?.longitude &&
        request.latitude &&
        request.longitude
      ) {
        distanceMeters = this.haversineMeters(
          donor.donor.location.latitude,
          donor.donor.location.longitude,
          request.latitude,
          request.longitude,
        )
      }

      return {
        ...donor,
        distanceMeters,
      }
    })
  }

  /**
   * Confirm that a donor has arrived at the hospital/donation site.
   * Only hospital/branch staff or the request creator can confirm arrival.
   * This transitions the donor status to EN_ROUTE and the request to CONFIRMED.
   */
  /** List all blood requests the user has participated in as a donor */
  async listMyParticipations(donorId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit

    const [participations, total] = await Promise.all([
      this.prisma.bloodRequestDonor.findMany({
        where: { donorId },
        skip,
        take: limit,
        orderBy: { agreedAt: "desc" },
        include: {
          bloodRequest: {
            select: {
              id: true,
              title: true,
              slug: true,
              blood: true,
              quantity: true,
              status: true,
              hospitalName: true,
              dateTime: true,
              createdAt: true,
              creator: {
                select: {
                  id: true,
                  slug: true,
                  profile: { select: { name: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.bloodRequestDonor.count({ where: { donorId } }),
    ])

    return {
      data: participations.map((p) => ({
        id: p.id,
        requestId: p.bloodRequestId,
        status: p.status,
        agreedAt: p.agreedAt,
        donatedAt: p.donatedAt,
        eta: p.eta,
        request: p.bloodRequest,
      })),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  async confirmDonorArrival(
    requestId: string,
    donorId: string,
    actor: AuthUser,
  ) {
    const participation = await this.prisma.bloodRequestDonor.findUnique({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
      include: {
        bloodRequest: {
          select: {
            id: true,
            title: true,
            creatorId: true,
            status: true,
            hospitalName: true,
          },
        },
        donor: {
          select: {
            id: true,
            slug: true,
            profile: { select: { name: true } },
          },
        },
      },
    })

    if (!participation) {
      throw new NotFoundException("Donor participation not found.")
    }

    // Only staff, admin, or request creator can confirm arrival
    const isRequestCreator = actor.sub === participation.bloodRequest.creatorId
    const isAdminOrStaff = this.isAdminOrStaff(actor.role)

    if (!isRequestCreator && !isAdminOrStaff) {
      throw new ForbiddenException(
        "Only the request creator or staff can confirm donor arrival.",
      )
    }

    if (participation.status === DonorStatus.CANCELLED) {
      throw new BadRequestException(
        "Cannot confirm arrival for a cancelled participation.",
      )
    }

    if (participation.status === DonorStatus.DONATED) {
      throw new BadRequestException("This donor has already donated.")
    }

    // Transition donor to EN_ROUTE (arrived at site)
    const updated = await this.prisma.bloodRequestDonor.update({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
      data: {
        status: DonorStatus.EN_ROUTE,
      },
    })

    // Auto-transition request: MATCHED → CONFIRMED
    if (participation.bloodRequest.status === BloodRequestStatus.MATCHED) {
      await this.prisma.bloodRequest.update({
        where: { id: requestId },
        data: { status: BloodRequestStatus.CONFIRMED },
      })
      this.emitRequestStatusChange(requestId, BloodRequestStatus.CONFIRMED, {
        reason: `Donor ${participation.donor.profile?.name ?? participation.donor.slug} arrival confirmed.`,
      })
    }

    this.emitDonorStatusUpdate(requestId, {
      donorId,
      status: updated.status,
      eta: updated.eta,
      donatedAt: updated.donatedAt,
      confirmedById: updated.confirmedById,
      source: "ARRIVAL_CONFIRMED",
    })

    // Notify the donor that their arrival was confirmed
    await this.notificationService.create({
      userId: donorId,
      type: NotificationType.BLOOD_REQUEST,
      title: "Arrival confirmed",
      body: `Your arrival at ${participation.bloodRequest.hospitalName} has been confirmed. Thank you for donating!`,
      data: {
        action: "DONOR_ARRIVAL_CONFIRMED",
        requestId,
      },
    })

    return {
      participation: updated,
      requestStatus:
        participation.bloodRequest.status === BloodRequestStatus.MATCHED
          ? BloodRequestStatus.CONFIRMED
          : participation.bloodRequest.status,
    }
  }

  /** Cancel donor participation — notifies requester and re-activates request if more donors needed */
  async cancelParticipation(requestId: string, donorId: string) {
    const participation = await this.prisma.bloodRequestDonor.findUnique({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
      include: {
        donor: {
          select: {
            id: true,
            slug: true,
            profile: { select: { name: true } },
          },
        },
        bloodRequest: {
          select: {
            id: true,
            creatorId: true,
            status: true,
            quantity: true,
            blood: true,
          },
        },
      },
    })

    if (!participation) {
      throw new NotFoundException("Donor participation not found.")
    }

    if (participation.status === DonorStatus.DONATED) {
      throw new BadRequestException("Cannot cancel a completed donation.")
    }

    if (participation.status === DonorStatus.CANCELLED) {
      throw new BadRequestException("Participation is already cancelled.")
    }

    const updated = await this.prisma.bloodRequestDonor.update({
      where: {
        bloodRequestId_donorId: {
          bloodRequestId: requestId,
          donorId,
        },
      },
      data: {
        status: DonorStatus.CANCELLED,
      },
    })

    this.emitDonorStatusUpdate(requestId, {
      donorId,
      status: updated.status,
      eta: updated.eta,
      donatedAt: updated.donatedAt,
      confirmedById: updated.confirmedById,
      source: "DONOR_CANCELLED",
    })

    // Notify the request creator about the cancellation
    const donorName =
      participation.donor?.profile?.name ||
      participation.donor?.slug ||
      "একজন ডোনার"

    try {
      await this.notificationService.create({
        userId: participation.bloodRequest.creatorId,
        type: NotificationType.BLOOD_REQUEST,
        title: "ডোনার বাতিল করেছেন",
        body: `${donorName} আপনার রক্তের অনুরোধ থেকে সরে এসেছেন। অন্য ডোনারদের খুঁজছি।`,
        data: {
          requestId,
          donorId,
          donorStatus: "CANCELLED",
        },
      })
    } catch {
      // Notification failure should not block cancellation
    }

    // Check if the request needs more donors and re-activate if necessary
    const activeDonorCount = await this.prisma.bloodRequestDonor.count({
      where: {
        bloodRequestId: requestId,
        status: { in: [DonorStatus.INTERESTED, DonorStatus.CONFIRMED, DonorStatus.EN_ROUTE] },
      },
    })

    const donatedCount = await this.prisma.bloodRequestDonor.count({
      where: {
        bloodRequestId: requestId,
        status: DonorStatus.DONATED,
      },
    })

    const needed = participation.bloodRequest.quantity - donatedCount

    // If more donors are needed and request was CONFIRMED/MATCHED, transition back to ACTIVE
    if (
      needed > activeDonorCount &&
      activeDonorCount < participation.bloodRequest.quantity &&
      (participation.bloodRequest.status === BloodRequestStatus.CONFIRMED ||
        participation.bloodRequest.status === BloodRequestStatus.MATCHED)
    ) {
      await this.prisma.bloodRequest.update({
        where: { id: requestId },
        data: { status: BloodRequestStatus.ACTIVE },
      })
      this.emitRequestStatusChange(requestId, BloodRequestStatus.ACTIVE, {
        previousStatus: participation.bloodRequest.status,
        reason: "Donor cancelled. Request re-activated to find more donors.",
      })
    }

    return updated
  }

  private async recordDonation(
    requestId: string,
    donorId: string,
    confirmerId: string,
    bloodGroup: string,
    options?: {
      donationPostContent?: string
      donationMediaUrls?: string[]
    },
  ): Promise<{
    fulfilled: boolean
    donatedCount: number
    requiredQuantity: number | null
  }> {
    return this.prisma.$transaction(async (tx) => {
      const donationTime = new Date()

      // Create donation history
      await tx.donationHistory.create({
        data: {
          donorId,
          requestId,
          confirmedById: confirmerId,
          bloodGroup: bloodGroup as any,
          units: 1,
          donatedAt: donationTime,
        },
      })

      // Update user's last donate date and profile totalDonated
      await tx.user.update({
        where: { id: donorId },
        data: { lastDonateDate: donationTime },
      })

      await tx.userProfile.update({
        where: { userId: donorId },
        data: { totalDonated: { increment: 1 } },
      })

      await tx.post.create({
        data: {
          authorId: donorId,
          visibility: "PUBLIC",
          content:
            options?.donationPostContent?.trim() ||
            `I just completed a blood donation (${bloodGroup}). Keep donating and save lives.`,
          mediaUrls: this.normalizeMediaUrls(options?.donationMediaUrls),
          metadata: {
            category: "DONATION",
            source: "blood_request_donation_confirmation",
            requestId,
            bloodGroup,
            confirmedById: confirmerId,
            donatedAt: donationTime.toISOString(),
          },
        },
      })

      const existingFollowUp = await tx.donationFollowUp.findFirst({
        where: {
          userId: donorId,
          requestId,
        },
        select: {
          id: true,
        },
      })

      if (!existingFollowUp) {
        await tx.donationFollowUp.create({
          data: {
            userId: donorId,
            requestId,
            sentAt: new Date(donationTime.getTime() + FOLLOW_UP_DELAY_MS),
          },
        })
      }

      // Award points
      const rewardAccount = await this.ensureRewardAccount(tx, donorId)
      const newTotal = rewardAccount.totalPoints + DONATION_POINTS

      await tx.rewardAccount.update({
        where: { id: rewardAccount.id },
        data: {
          totalPoints: newTotal,
          badgeLevel: badgeLevelForPoints(newTotal),
        },
      })

      await tx.pointTransaction.create({
        data: {
          rewardAccountId: rewardAccount.id,
          userId: donorId,
          action: PointAction.BLOOD_DONATION,
          points: DONATION_POINTS,
          referenceId: requestId,
          notes: "Points awarded for verified blood donation.",
        },
      })

      // Award referral bonus if applicable
      const donor = await tx.user.findUnique({
        where: { id: donorId },
        select: { referredById: true },
      })

      if (donor?.referredById) {
        const referral = await tx.referral.findUnique({
          where: { refereeId: donorId },
        })

        if (referral && referral.status !== "DONATED") {
          await tx.referral.update({
            where: { id: referral.id },
            data: {
              status: "DONATED",
              firstDonationAt: donationTime,
            },
          })

          const referrerRewardAccount = await this.ensureRewardAccount(
            tx,
            donor.referredById,
          )
          const refNewTotal =
            referrerRewardAccount.totalPoints + REFERRAL_DONATION_POINTS

          await tx.rewardAccount.update({
            where: { id: referrerRewardAccount.id },
            data: {
              totalPoints: refNewTotal,
              badgeLevel: badgeLevelForPoints(refNewTotal),
            },
          })

          await tx.pointTransaction.create({
            data: {
              rewardAccountId: referrerRewardAccount.id,
              userId: donor.referredById,
              action: PointAction.REFERRAL_DONATION,
              points: REFERRAL_DONATION_POINTS,
              referenceId: donorId,
              notes: "Referral donation bonus.",
            },
          })
        }
      }

      // Check if request should be fulfilled
      const request = await tx.bloodRequest.findUnique({
        where: { id: requestId },
        select: { quantity: true },
      })

      const donatedCount = await tx.bloodRequestDonor.count({
        where: {
          bloodRequestId: requestId,
          status: DonorStatus.DONATED,
        },
      })

      let fulfilled = false
      if (request && donatedCount >= request.quantity) {
        await tx.bloodRequest.update({
          where: { id: requestId },
          data: { status: BloodRequestStatus.FULFILLED },
        })
        fulfilled = true
      }

      return {
        fulfilled,
        donatedCount,
        requiredQuantity: request?.quantity ?? null,
      }
    })
  }

  private async createConnectionMessage(params: {
    conversationId: string
    senderId: string
    request: {
      id: string
      title: string
      blood: string
      quantity: number
      contact: string
      hospitalName: string
      latitude: number
      longitude: number
      dateTime: Date
    }
    donor: {
      id: string
      profile: {
        name: string
        division: string
        district: string
        thana: string | null
      } | null
      location: {
        latitude: number
        longitude: number
        updatedAt: Date
      } | null
    }
  }) {
    const requestMapUrl = `https://www.google.com/maps?q=${params.request.latitude},${params.request.longitude}`
    const donorMapUrl = params.donor.location
      ? `https://www.google.com/maps?q=${params.donor.location.latitude},${params.donor.location.longitude}`
      : null
    const donorArea = [
      params.donor.profile?.thana,
      params.donor.profile?.district,
      params.donor.profile?.division,
    ]
      .filter(Boolean)
      .join(", ")

    const content = [
      `Blood request connection approved.`,
      `Request: ${params.request.title}`,
      `Blood: ${params.request.blood} (${params.request.quantity} unit${params.request.quantity > 1 ? "s" : ""})`,
      `Hospital: ${params.request.hospitalName}`,
      `Requester contact: ${params.request.contact}`,
      `Hospital map: ${requestMapUrl}`,
      donorArea ? `Donor area: ${donorArea}` : "",
      donorMapUrl
        ? `Donor live map: ${donorMapUrl}`
        : "Donor live map: not shared yet",
    ]
      .filter(Boolean)
      .join("\n")

    const message = await this.prisma.message.create({
      data: {
        conversationId: params.conversationId,
        senderId: params.senderId,
        type: MessageType.SYSTEM,
        content,
        attachments: {
          source: "blood_request_connection",
          requestId: params.request.id,
          requestLocation: {
            latitude: params.request.latitude,
            longitude: params.request.longitude,
            label: params.request.hospitalName,
            mapUrl: requestMapUrl,
          },
          donorLocation: params.donor.location
            ? {
                userId: params.donor.id,
                latitude: params.donor.location.latitude,
                longitude: params.donor.location.longitude,
                label: params.donor.profile?.name ?? "Donor location",
                mapUrl: donorMapUrl,
                updatedAt: params.donor.location.updatedAt,
              }
            : null,
        },
      },
    })

    await this.prisma.conversation.update({
      where: { id: params.conversationId },
      data: { lastMessageAt: message.createdAt },
    })

    this.realtimeService.emitToConversation(
      params.conversationId,
      "message.created",
      message,
    )
  }

  private async ensureRewardAccount(
    tx: Prisma.TransactionClient,
    userId: string,
  ) {
    const existing = await tx.rewardAccount.findUnique({
      where: { userId },
      select: { id: true, totalPoints: true },
    })

    if (existing) return existing

    return tx.rewardAccount.create({
      data: {
        userId,
        totalPoints: 0,
        badgeLevel: BadgeLevel.NONE,
      },
      select: { id: true, totalPoints: true },
    })
  }

  private isAdminOrStaff(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF ||
      role === UserRole.BRANCH_MANAGER ||
      role === UserRole.BRANCH_STAFF
    )
  }

  private normalizeMediaUrls(mediaUrls?: string[]): string[] {
    if (!mediaUrls) {
      return []
    }

    return mediaUrls.map((url) => url.trim()).filter((url) => url.length > 0)
  }

  private emitDonorStatusUpdate(
    requestId: string,
    payload: {
      donorId: string
      status: DonorStatus
      eta: number | null
      donatedAt: Date | null
      confirmedById: string | null
      source: string
    },
  ) {
    this.realtimeService.emitToRequest(
      requestId,
      "request.donor_status.updated",
      {
        requestId,
        donorId: payload.donorId,
        status: payload.status,
        eta: payload.eta,
        donatedAt: payload.donatedAt,
        confirmedById: payload.confirmedById,
        source: payload.source,
        at: new Date().toISOString(),
      },
    )
  }

  private emitRequestStatusChange(
    requestId: string,
    status: BloodRequestStatus,
    extra?: Record<string, unknown>,
  ) {
    this.realtimeService.emitToRequest(requestId, "request.status.changed", {
      requestId,
      status,
      at: new Date().toISOString(),
      ...(extra ?? {}),
    })
  }
}
