import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common"
import {
  BranchRole,
  BranchVerificationStatus,
  FoundationRole,
  Prisma,
  UserRole,
} from "@prisma/client"
import { PrismaService } from "../../common/prisma/prisma.service"
import { AuthUser } from "../auth/types/auth-user.type"
import { CreateBranchDto } from "./dto/create-branch.dto"
import { ReviewBranchVerificationDto } from "./dto/review-branch-verification.dto"
import { UpdateBranchDto } from "./dto/update-branch.dto"

@Injectable()
export class BranchService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateBranchDto, actor: AuthUser) {
    const foundation = await this.prisma.foundation.findUnique({
      where: { id: dto.foundationId },
      select: { id: true },
    })

    if (!foundation) {
      throw new NotFoundException("Foundation does not exist.")
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(dto.foundationId, actor.sub)
    }

    if (dto.managerUserId) {
      const manager = await this.prisma.user.findUnique({
        where: { id: dto.managerUserId },
        select: { id: true },
      })

      if (!manager) {
        throw new NotFoundException("Manager user does not exist.")
      }
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const createdByOwner = actor.role === UserRole.FOUNDATION_OWNER
        const initialStatus = createdByOwner
          ? BranchVerificationStatus.PENDING
          : BranchVerificationStatus.APPROVED
        const branch = await tx.branch.create({
          data: {
            foundationId: dto.foundationId,
            slug: dto.slug,
            name: dto.name,
            division: dto.division,
            district: dto.district,
            thana: dto.thana,
            address: dto.address,
            contact: dto.contact,
            email: dto.email,
            latitude: dto.latitude,
            longitude: dto.longitude,
            isActive: createdByOwner ? false : true,
            verificationStatus: initialStatus,
            reviewedBy: createdByOwner ? undefined : actor.sub,
            reviewedAt: createdByOwner ? undefined : new Date(),
          },
        })

        await tx.branch.update({
          where: { id: branch.id },
          data: {
            verificationAudits: {
              create: {
                actorId: actor.sub,
                fromStatus: null,
                toStatus: initialStatus,
                note: createdByOwner
                  ? "Branch submitted for verification by foundation owner."
                  : "Branch created and approved by platform admin.",
              },
            },
          },
        })

        if (dto.managerUserId) {
          await tx.branchMember.create({
            data: {
              branchId: branch.id,
              userId: dto.managerUserId,
              role: BranchRole.MANAGER,
            },
          })
        }

        return tx.branch.findUnique({
          where: { id: branch.id },
          include: {
            reviewer: {
              select: {
                id: true,
                slug: true,
                profile: {
                  select: {
                    name: true,
                  },
                },
              },
            },
            members: true,
            inventory: true,
          },
        })
      })
    } catch (error) {
      this.rethrowKnownErrors(error)
    }
  }

  async list(
    foundationId: string | undefined,
    actor: AuthUser,
    ownedOnly = false,
    verificationStatus?: BranchVerificationStatus,
  ) {
    if (actor.role === UserRole.FOUNDATION_OWNER && foundationId) {
      await this.assertFoundationOwnership(foundationId, actor.sub)
    }

    const baseWhere =
      actor.role === UserRole.FOUNDATION_OWNER || ownedOnly
        ? {
            foundationId,
            foundation: {
              members: {
                some: {
                  userId: actor.sub,
                  role: FoundationRole.OWNER,
                },
              },
            },
          }
        : foundationId
          ? { foundationId }
          : undefined

    const where: Prisma.BranchWhereInput | undefined = verificationStatus
      ? {
          ...(baseWhere ?? {}),
          verificationStatus,
        }
      : baseWhere

    return this.prisma.branch.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        reviewer: {
          select: {
            id: true,
            slug: true,
            profile: {
              select: {
                name: true,
              },
            },
          },
        },
        foundation: true,
        _count: {
          select: {
            members: true,
            inventory: true,
            bloodRequests: true,
          },
        },
      },
    })
  }

  async findById(id: string, actor: AuthUser) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      include: {
        reviewer: {
          select: {
            id: true,
            slug: true,
            profile: {
              select: {
                name: true,
              },
            },
          },
        },
        foundation: true,
        members: true,
        inventory: true,
      },
    })

    if (!branch) {
      throw new NotFoundException("Branch not found.")
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(branch.foundation.id, actor.sub)
    }

    return branch
  }

  async update(id: string, dto: UpdateBranchDto, actor: AuthUser) {
    const existing = await this.prisma.branch.findUnique({
      where: { id },
      include: { foundation: true },
    })

    if (!existing) {
      throw new NotFoundException("Branch not found.")
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(existing.foundation.id, actor.sub)
      if (dto.isActive !== undefined) {
        throw new ForbiddenException(
          "Only platform admins can change branch activation/verification state.",
        )
      }
    }

    let targetFoundationId = existing.foundationId
    if (dto.foundationId && dto.foundationId !== existing.foundationId) {
      const targetFoundation = await this.prisma.foundation.findUnique({
        where: { id: dto.foundationId },
        select: { id: true },
      })

      if (!targetFoundation) {
        throw new NotFoundException("Target foundation does not exist.")
      }

      if (actor.role === UserRole.FOUNDATION_OWNER) {
        await this.assertFoundationOwnership(dto.foundationId, actor.sub)
      }

      targetFoundationId = dto.foundationId
    }

    if (dto.managerUserId) {
      const manager = await this.prisma.user.findUnique({
        where: { id: dto.managerUserId },
        select: { id: true },
      })
      if (!manager) {
        throw new NotFoundException("Manager user does not exist.")
      }
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const activationPatch = this.resolveActivationPatch(actor, dto.isActive)

        const updated = await tx.branch.update({
          where: { id },
          data: {
            foundationId: targetFoundationId,
            slug: dto.slug,
            name: dto.name,
            division: dto.division,
            district: dto.district,
            thana: dto.thana,
            address: dto.address,
            contact: dto.contact,
            email: dto.email,
            latitude: dto.latitude,
            longitude: dto.longitude,
            ...activationPatch,
          },
          include: {
            foundation: true,
            members: true,
            inventory: true,
          },
        })

        const nextStatus = activationPatch.verificationStatus as
          | BranchVerificationStatus
          | undefined

        if (nextStatus && nextStatus !== existing.verificationStatus) {
          await tx.branch.update({
            where: { id },
            data: {
              verificationAudits: {
                create: {
                  actorId: actor.sub,
                  fromStatus: existing.verificationStatus,
                  toStatus: nextStatus,
                  note: "Status changed through branch activation update endpoint.",
                },
              },
            },
          })
        }

        if (dto.managerUserId) {
          await tx.branchMember.upsert({
            where: {
              branchId_userId: {
                branchId: id,
                userId: dto.managerUserId,
              },
            },
            create: {
              branchId: id,
              userId: dto.managerUserId,
              role: BranchRole.MANAGER,
            },
            update: {
              role: BranchRole.MANAGER,
              isActive: true,
            },
          })
        }

        return tx.branch.findUnique({
          where: { id: updated.id },
          include: {
            reviewer: {
              select: {
                id: true,
                slug: true,
                profile: {
                  select: {
                    name: true,
                  },
                },
              },
            },
            foundation: true,
            members: true,
            inventory: true,
          },
        })
      })
    } catch (error) {
      this.rethrowKnownErrors(error)
    }
  }

  async reviewVerification(
    id: string,
    dto: ReviewBranchVerificationDto,
    actor: AuthUser,
  ) {
    if (!this.isPlatformAdmin(actor.role)) {
      throw new ForbiddenException(
        "Only platform admins can review branch verification.",
      )
    }

    const existing = await this.prisma.branch.findUnique({
      where: { id },
      select: { id: true, verificationStatus: true },
    })

    if (!existing) {
      throw new NotFoundException("Branch not found.")
    }

    const now = new Date()
    const normalizedNote = dto.note?.trim()

    const data: Prisma.BranchUncheckedUpdateInput = {
      verificationStatus: dto.status,
      verificationNote:
        normalizedNote === undefined ? undefined : normalizedNote || null,
    }

    if (dto.status === BranchVerificationStatus.APPROVED) {
      data.isActive = true
      data.reviewedBy = actor.sub
      data.reviewedAt = now
    } else if (dto.status === BranchVerificationStatus.REJECTED) {
      data.isActive = false
      data.reviewedBy = actor.sub
      data.reviewedAt = now
    } else {
      data.isActive = false
      data.reviewedBy = null
      data.reviewedAt = null
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.branch.update({
        where: { id },
        data,
        include: {
          reviewer: {
            select: {
              id: true,
              slug: true,
              profile: {
                select: {
                  name: true,
                },
              },
            },
          },
          foundation: true,
          members: true,
          inventory: true,
        },
      })

      await tx.branch.update({
        where: { id },
        data: {
          verificationAudits: {
            create: {
              actorId: actor.sub,
              fromStatus: existing.verificationStatus,
              toStatus: dto.status,
              note: normalizedNote || null,
            },
          },
        },
      })

      return updated
    })
  }

  async listVerificationHistory(
    id: string,
    actor: AuthUser,
    page = 1,
    limit = 20,
    status?: BranchVerificationStatus,
    fromDate?: Date,
    toDate?: Date,
    reviewerQ?: string,
  ) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      include: {
        foundation: {
          select: { id: true },
        },
      },
    })

    if (!branch) {
      throw new NotFoundException("Branch not found.")
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(branch.foundation.id, actor.sub)
    }

    const safePage = Math.max(1, page)
    const safeLimit = Math.min(Math.max(limit, 1), 100)
    const skip = (safePage - 1) * safeLimit
    const reviewerSearch = reviewerQ?.trim()

    const where: Prisma.BranchVerificationAuditWhereInput = {
      ...(status ? { toStatus: status } : {}),
      ...(fromDate || toDate
        ? {
            createdAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),
      ...(reviewerSearch
        ? {
            actor: {
              is: {
                OR: [
                  {
                    slug: {
                      contains: reviewerSearch,
                      mode: "insensitive",
                    },
                  },
                  {
                    profile: {
                      is: {
                        name: {
                          contains: reviewerSearch,
                          mode: "insensitive",
                        },
                      },
                    },
                  },
                ],
              },
            },
          }
        : {}),
    }

    const [withHistory, withCount] = await Promise.all([
      this.prisma.branch.findUnique({
        where: { id },
        select: {
          verificationAudits: {
            where,
            orderBy: { createdAt: "desc" },
            skip,
            take: safeLimit,
            include: {
              actor: {
                select: {
                  id: true,
                  slug: true,
                  profile: {
                    select: {
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.branch.findUnique({
        where: { id },
        select: {
          verificationAudits: {
            where,
            select: { id: true },
          },
        },
      }),
    ])

    const rows = withHistory?.verificationAudits ?? []
    const total = withCount?.verificationAudits.length ?? 0

    return {
      data: rows,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    }
  }

  async remove(id: string, actor: AuthUser) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      include: {
        foundation: true,
        _count: {
          select: {
            inventory: true,
            batches: true,
            stockLogs: true,
            transfersOut: true,
            transfersIn: true,
            bloodRequests: true,
          },
        },
      },
    })

    if (!branch) {
      throw new NotFoundException("Branch not found.")
    }

    if (actor.role === UserRole.FOUNDATION_OWNER) {
      await this.assertFoundationOwnership(branch.foundation.id, actor.sub)
    }

    const hasDependentData =
      branch._count.inventory > 0 ||
      branch._count.batches > 0 ||
      branch._count.stockLogs > 0 ||
      branch._count.transfersOut > 0 ||
      branch._count.transfersIn > 0 ||
      branch._count.bloodRequests > 0

    if (hasDependentData) {
      throw new BadRequestException(
        "Cannot delete branch with inventory, requests, transfers, or logs.",
      )
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.branchMember.deleteMany({
        where: { branchId: id },
      })
      await tx.branch.delete({
        where: { id },
      })
    })

    return {
      id,
      deleted: true,
    }
  }

  private async assertFoundationOwnership(
    foundationId: string,
    userId: string,
  ): Promise<void> {
    const membership = await this.prisma.foundationMember.findFirst({
      where: {
        foundationId,
        userId,
        role: FoundationRole.OWNER,
      },
      select: { id: true },
    })

    if (!membership) {
      throw new ForbiddenException(
        "You can manage branches only for foundations that you own.",
      )
    }
  }

  private rethrowKnownErrors(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        throw new BadRequestException(
          "A unique field already exists (slug/email).",
        )
      }

      if (error.code === "P2003") {
        throw new BadRequestException(
          "Invalid relation reference in request payload.",
        )
      }
    }

    throw error
  }

  private resolveActivationPatch(
    actor: AuthUser,
    isActive: boolean | undefined,
  ): Partial<
    Pick<
      Prisma.BranchUncheckedUpdateInput,
      "isActive" | "verificationStatus" | "reviewedAt" | "reviewedBy"
    >
  > {
    if (isActive === undefined) {
      return {}
    }

    if (!this.isPlatformAdmin(actor.role)) {
      throw new ForbiddenException(
        "Only platform admins can change branch activation/verification state.",
      )
    }

    if (isActive) {
      return {
        isActive: true,
        verificationStatus: BranchVerificationStatus.APPROVED,
        reviewedAt: new Date(),
        reviewedBy: actor.sub,
      }
    }

    return {
      isActive: false,
      verificationStatus: BranchVerificationStatus.REJECTED,
      reviewedAt: new Date(),
      reviewedBy: actor.sub,
    }
  }

  async getDashboard(branchId: string, currentUser: AuthUser) {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: {
        id: true,
        name: true,
        slug: true,
        division: true,
        district: true,
        thana: true,
        address: true,
        isActive: true,
        foundation: { select: { id: true, name: true } },
      },
    })

    if (!branch) {
      throw new NotFoundException("Branch not found.")
    }

    // Inventory by blood group
    const inventoryRows = await this.prisma.bloodInventory.findMany({
      where: { branchId },
      select: { bloodGroup: true, units: true, minStock: true },
    })

    const inventoryByBloodGroup = inventoryRows.map((row) => ({
      bloodGroup: row.bloodGroup,
      units: row.units,
      minStock: row.minStock,
    }))

    const totalUnits = inventoryRows.reduce((sum, r) => sum + r.units, 0)

    // Critical blood groups (below minStock)
    const criticalGroups = inventoryRows
      .filter((r) => r.units < r.minStock)
      .map((r) => ({
        bloodGroup: r.bloodGroup,
        units: r.units,
        minStock: r.minStock,
      }))

    // Active/critical blood requests for this branch
    const activeRequests = await this.prisma.bloodRequest.count({
      where: {
        branchId,
        status: { in: ["PENDING", "ACTIVE"] },
      },
    })

    const criticalRequests = await this.prisma.bloodRequest.count({
      where: {
        branchId,
        status: { in: ["PENDING", "ACTIVE"] },
        urgencyLevel: "CRITICAL",
      },
    })

    // Confirmed/en-route donors incoming (donors who confirmed a request for this branch)
    const incomingDonors = await this.prisma.bloodRequestDonor.count({
      where: {
        status: { in: ["CONFIRMED", "EN_ROUTE"] },
        bloodRequest: { branchId },
      },
    })

    // Transfers in progress
    const transfersInProgress = await this.prisma.stockTransfer.count({
      where: {
        OR: [{ fromBranchId: branchId }, { toBranchId: branchId }],
        status: { in: ["APPROVED", "IN_TRANSIT"] },
      },
    })

    // Recent urgent/critical requests (alerts)
    const recentAlerts = await this.prisma.bloodRequest.findMany({
      where: {
        branchId,
        status: { in: ["PENDING", "ACTIVE"] },
        urgencyLevel: { in: ["URGENT", "CRITICAL"] },
      },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        title: true,
        blood: true,
        urgencyLevel: true,
        status: true,
        createdAt: true,
        name: true,
      },
    })

    // Pending transfers
    const pendingTransfers = await this.prisma.stockTransfer.findMany({
      where: {
        OR: [{ fromBranchId: branchId }, { toBranchId: branchId }],
        status: { in: ["REQUESTED", "APPROVED", "IN_TRANSIT"] },
      },
      orderBy: { requestedAt: "desc" },
      take: 5,
      select: {
        id: true,
        fromBranch: { select: { name: true } },
        toBranch: { select: { name: true } },
        bloodGroup: true,
        units: true,
        status: true,
        requestedAt: true,
      },
    })

    return {
      branch,
      stats: {
        totalUnits,
        criticalRequests,
        activeRequests,
        incomingDonors,
        transfersInProgress,
      },
      inventoryByBloodGroup,
      criticalGroups,
      recentAlerts,
      pendingTransfers,
    }
  }

  private isPlatformAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    )
  }
}
