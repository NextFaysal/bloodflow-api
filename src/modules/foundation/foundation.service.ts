import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FoundationMemberInviteStatus,
  FoundationJoinRequestStatus,
  FoundationRole,
  BranchVerificationStatus,
  BloodGroup,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateFoundationCampaignDto } from './dto/create-foundation-campaign.dto';
import { CreateFoundationDto } from './dto/create-foundation.dto';
import { ReviewFoundationJoinRequestDto } from './dto/review-foundation-join-request.dto';
import { UpdateFoundationDto } from './dto/update-foundation.dto';
import { UpdateFoundationCampaignDto } from './dto/update-foundation-campaign.dto';

type FoundationCampaignStatusValue =
  | 'DRAFT'
  | 'ACTIVE'
  | 'COMPLETED'
  | 'CANCELLED';
type LastDonationFilter =
  | 'ALL'
  | 'NEVER'
  | 'WITHIN_3M'
  | 'WITHIN_6M'
  | 'WITHIN_12M'
  | 'OVER_12M';
type DonationEligibilityFilter = 'ALL' | 'ELIGIBLE_NOW' | 'COOLDOWN';

@Injectable()
export class FoundationService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateFoundationDto, creatorId: string) {
    const creator = await this.prisma.user.findUnique({
      where: { id: creatorId },
      select: { id: true },
    });

    if (!creator) {
      throw new NotFoundException('Creator user does not exist.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const foundation = await tx.foundation.create({
          data: {
            slug: dto.slug,
            name: dto.name,
            description: dto.description,
            logo: dto.logo,
            website: dto.website,
            contact: dto.contact,
            email: dto.email,
            address: dto.address,
            division: dto.division,
            district: dto.district,
            thana: dto.thana,
            publicMemberLimit:
              dto.publicMemberLimit !== undefined
                ? this.sanitizePublicMemberLimit(dto.publicMemberLimit)
                : undefined,
            publicBranchLimit:
              dto.publicBranchLimit !== undefined
                ? this.sanitizePublicBranchLimit(dto.publicBranchLimit)
                : undefined,
            publicShowBranches: dto.publicShowBranches,
            publicShowCampaigns: dto.publicShowCampaigns,
            creatorId,
          },
        });

        await tx.foundationMember.create({
          data: {
            foundationId: foundation.id,
            userId: creatorId,
            role: FoundationRole.OWNER,
          },
        });

        return tx.foundation.findUnique({
          where: { id: foundation.id },
          include: {
            members: true,
            branches: true,
          },
        });
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(
    page: number,
    limit: number,
    actor: AuthUser,
    ownedOnly = false,
    filters?: {
      q?: string;
      division?: string;
      district?: string;
      thana?: string;
      fromDate?: string;
      toDate?: string;
    },
  ) {
    const safePage = Number.isFinite(page) && page > 0 ? page : 1;
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const skip = (safePage - 1) * safeLimit;
    const normalizedQ = filters?.q?.trim();
    const fromDate = filters?.fromDate?.trim()
      ? this.parseDateOnlyOrThrow(filters.fromDate.trim(), 'fromDate')
      : undefined;
    const toDate = filters?.toDate?.trim()
      ? this.parseDateOnlyOrThrow(filters.toDate.trim(), 'toDate')
      : undefined;
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException('fromDate cannot be later than toDate.');
    }

    const createdAtFilter: Prisma.DateTimeFilter | undefined =
      fromDate || toDate
        ? {
            ...(fromDate ? { gte: fromDate } : {}),
            ...(toDate
              ? {
                  lt: (() => {
                    const nextDay = new Date(toDate);
                    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
                    return nextDay;
                  })(),
                }
              : {}),
          }
        : undefined;

    const roleScopeFilter =
      actor.role === UserRole.FOUNDATION_OWNER || ownedOnly
        ? {
            members: {
              some: {
                userId: actor.sub,
              },
            },
          }
        : {};

    const filter: Prisma.FoundationWhereInput = {
      ...roleScopeFilter,
      ...(filters?.division ? { division: filters.division } : {}),
      ...(filters?.district ? { district: filters.district } : {}),
      ...(filters?.thana ? { thana: filters.thana } : {}),
      ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
      ...(normalizedQ
        ? {
            OR: [
              { name: { contains: normalizedQ, mode: 'insensitive' } },
              { slug: { contains: normalizedQ, mode: 'insensitive' } },
              { description: { contains: normalizedQ, mode: 'insensitive' } },
              { address: { contains: normalizedQ, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.foundation.findMany({
        where: filter,
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          _count: {
            select: {
              branches: true,
              members: true,
            },
          },
        },
      }),
      this.prisma.foundation.count({ where: filter }),
    ]);

    return {
      items,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async listPublic(
    page: number,
    limit: number,
    filters?: {
      q?: string;
      division?: string;
      district?: string;
      thana?: string;
      fromDate?: string;
      toDate?: string;
    },
  ) {
    const safePage = Number.isFinite(page) && page > 0 ? page : 1;
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const skip = (safePage - 1) * safeLimit;

    const normalizedQ = filters?.q?.trim();
    const fromDate = filters?.fromDate?.trim()
      ? this.parseDateOnlyOrThrow(filters.fromDate.trim(), 'fromDate')
      : undefined;
    const toDate = filters?.toDate?.trim()
      ? this.parseDateOnlyOrThrow(filters.toDate.trim(), 'toDate')
      : undefined;
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException('fromDate cannot be later than toDate.');
    }

    const createdAtFilter: Prisma.DateTimeFilter | undefined =
      fromDate || toDate
        ? {
            ...(fromDate ? { gte: fromDate } : {}),
            ...(toDate
              ? {
                  lt: (() => {
                    const nextDay = new Date(toDate);
                    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
                    return nextDay;
                  })(),
                }
              : {}),
          }
        : undefined;

    const where: Prisma.FoundationWhereInput = {
      isVerified: true,
      ...(filters?.division ? { division: filters.division } : {}),
      ...(filters?.district ? { district: filters.district } : {}),
      ...(filters?.thana ? { thana: filters.thana } : {}),
      ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
      ...(normalizedQ
        ? {
            OR: [
              { name: { contains: normalizedQ, mode: 'insensitive' } },
              { slug: { contains: normalizedQ, mode: 'insensitive' } },
              { description: { contains: normalizedQ, mode: 'insensitive' } },
              { address: { contains: normalizedQ, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.foundation.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          _count: {
            select: {
              members: true,
              branches: true,
              campaigns: true,
            },
          },
        },
      }),
      this.prisma.foundation.count({ where }),
    ]);

    return {
      items,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getPublicProfileBySlug(slug: string) {
    const normalizedSlug = slug.trim();

    const foundation = await this.prisma.foundation.findFirst({
      where: {
        slug: {
          equals: normalizedSlug,
          mode: 'insensitive',
        },
        isVerified: true,
      },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        logo: true,
        website: true,
        contact: true,
        email: true,
        address: true,
        division: true,
        district: true,
        thana: true,
        publicMemberLimit: true,
        publicBranchLimit: true,
        publicShowBranches: true,
        publicShowCampaigns: true,
        isVerified: true,
        createdAt: true,
        creator: {
          select: {
            id: true,
            slug: true,
            profile: {
              select: {
                name: true,
                profileImage: true,
              },
            },
          },
        },
        members: {
          take: 10,
          orderBy: [{ joinedAt: 'asc' }],
          select: {
            id: true,
            role: true,
            joinedAt: true,
            user: {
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
                    isAvailable: true,
                    totalDonated: true,
                  },
                },
              },
            },
          },
        },
        branches: {
          where: {
            isActive: true,
            verificationStatus: BranchVerificationStatus.APPROVED,
          },
          orderBy: [{ createdAt: 'desc' }],
          take: 20,
          select: {
            id: true,
            slug: true,
            name: true,
            division: true,
            district: true,
            thana: true,
            address: true,
            contact: true,
            email: true,
            createdAt: true,
          },
        },
        campaigns: {
          where: {
            isPublic: true,
          },
          orderBy: [{ createdAt: 'desc' }],
          take: 20,
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            targetUnits: true,
            collectedUnits: true,
            startsAt: true,
            endsAt: true,
            createdAt: true,
          },
        },
        _count: {
          select: {
            members: true,
            branches: true,
            campaigns: true,
          },
        },
      },
    });

    if (!foundation) {
      throw new NotFoundException('Public foundation profile not found.');
    }

    const publicMemberLimit = this.sanitizePublicMemberLimit(
      foundation.publicMemberLimit,
    );
    const publicBranchLimit = this.sanitizePublicBranchLimit(
      foundation.publicBranchLimit,
    );

    return {
      ...foundation,
      members: foundation.members.slice(0, publicMemberLimit),
      branches: foundation.publicShowBranches
        ? foundation.branches.slice(0, publicBranchLimit)
        : [],
      campaigns: foundation.publicShowCampaigns ? foundation.campaigns : [],
      publicMemberLimit,
      publicBranchLimit,
    };
  }

  async findById(id: string, actor: AuthUser) {
    return this.getScopedFoundationById(id, actor);
  }

  async update(id: string, dto: UpdateFoundationDto, actor: AuthUser) {
    const foundation = await this.getScopedFoundationById(id, actor);

    if (
      dto.isVerified !== undefined &&
      actor.role !== UserRole.SUPER_ADMIN &&
      actor.role !== UserRole.ADMIN_SYSTEM &&
      actor.role !== UserRole.ADMIN_BF
    ) {
      throw new ForbiddenException(
        'Only platform admins can change foundation verification status.',
      );
    }

    try {
      return await this.prisma.foundation.update({
        where: { id: foundation.id },
        data: {
          slug: dto.slug,
          name: dto.name,
          description: dto.description,
          logo: dto.logo,
          website: dto.website,
          contact: dto.contact,
          email: dto.email,
          address: dto.address,
          division: dto.division,
          district: dto.district,
          thana: dto.thana,
          publicMemberLimit:
            dto.publicMemberLimit !== undefined
              ? this.sanitizePublicMemberLimit(dto.publicMemberLimit)
              : undefined,
          publicBranchLimit:
            dto.publicBranchLimit !== undefined
              ? this.sanitizePublicBranchLimit(dto.publicBranchLimit)
              : undefined,
          publicShowBranches: dto.publicShowBranches,
          publicShowCampaigns: dto.publicShowCampaigns,
          isVerified: dto.isVerified,
        },
        include: {
          members: true,
          branches: true,
        },
      });
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async requestJoin(foundationId: string, actor: AuthUser, note?: string) {
    const foundation = await this.prisma.foundation.findUnique({
      where: { id: foundationId },
      select: { id: true, isVerified: true },
    });

    if (!foundation) {
      throw new NotFoundException('Foundation not found.');
    }

    if (!foundation.isVerified) {
      throw new BadRequestException(
        'You can request to join only after organization approval.',
      );
    }

    const existingMembership = await this.prisma.foundationMember.findFirst({
      where: {
        foundationId,
        userId: actor.sub,
      },
      select: { id: true },
    });

    if (existingMembership) {
      throw new BadRequestException('You are already a member of this organization.');
    }

    const normalizedNote = note?.trim();

    return this.prisma.foundationJoinRequest.upsert({
      where: {
        foundationId_userId: {
          foundationId,
          userId: actor.sub,
        },
      },
      create: {
        foundationId,
        userId: actor.sub,
        note: normalizedNote || null,
      },
      update: {
        status: FoundationJoinRequestStatus.PENDING,
        note: normalizedNote || null,
        reviewedBy: null,
        reviewedAt: null,
      },
      include: {
        foundation: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
      },
    });
  }

  async createMemberInvite(
    foundationId: string,
    actor: AuthUser,
    userId?: string,
    userSlug?: string,
    note?: string,
  ) {
    await this.assertCanManageFoundation(foundationId, actor);

    const candidateUserId = userId?.trim();
    const candidateUserSlug = userSlug?.trim();
    if (!candidateUserId && !candidateUserSlug) {
      throw new BadRequestException('Either userId or userSlug is required.');
    }

    const foundation = await this.prisma.foundation.findUnique({
      where: { id: foundationId },
      select: { id: true, isVerified: true },
    });

    if (!foundation) {
      throw new NotFoundException('Foundation not found.');
    }

    const invitee = await this.prisma.user.findFirst({
      where: {
        ...(candidateUserId ? { id: candidateUserId } : {}),
        ...(candidateUserSlug ? { slug: candidateUserSlug } : {}),
      },
      select: {
        id: true,
        slug: true,
      },
    });

    if (!invitee) {
      throw new NotFoundException('Target user not found.');
    }

    const existingMembership = await this.prisma.foundationMember.findFirst({
      where: {
        foundationId,
        userId: invitee.id,
      },
      select: { id: true },
    });
    if (existingMembership) {
      throw new BadRequestException(
        'This user is already a member of the organization.',
      );
    }

    const normalizedNote = note?.trim();

    return this.prisma.foundationMemberInvite.upsert({
      where: {
        foundationId_inviteeId: {
          foundationId,
          inviteeId: invitee.id,
        },
      },
      create: {
        foundationId,
        inviterId: actor.sub,
        inviteeId: invitee.id,
        note: normalizedNote || null,
      },
      update: {
        inviterId: actor.sub,
        status: FoundationMemberInviteStatus.PENDING,
        note: normalizedNote || null,
        respondedAt: null,
      },
      include: {
        foundation: {
          select: {
            id: true,
            slug: true,
            name: true,
            isVerified: true,
          },
        },
        inviter: {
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
        invitee: {
          select: {
            id: true,
            slug: true,
          },
        },
      },
    });
  }

  async listMyJoinRequests(
    userId: string,
    status?: FoundationJoinRequestStatus,
  ) {
    return this.prisma.foundationJoinRequest.findMany({
      where: {
        userId,
        ...(status ? { status } : {}),
      },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      include: {
        foundation: {
          select: {
            id: true,
            slug: true,
            name: true,
            isVerified: true,
          },
        },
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
      },
    });
  }

  async listMyMemberInvites(
    userId: string,
    status?: FoundationMemberInviteStatus,
    page = 1,
    limit = 20,
  ) {
    const safePage = Number.isFinite(page) && page > 0 ? page : 1;
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const skip = (safePage - 1) * safeLimit;
    const where: Prisma.FoundationMemberInviteWhereInput = {
      inviteeId: userId,
      ...(status ? { status } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.foundationMemberInvite.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          foundation: {
            select: {
              id: true,
              slug: true,
              name: true,
              isVerified: true,
            },
          },
          inviter: {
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
      }),
      this.prisma.foundationMemberInvite.count({ where }),
    ]);

    return {
      items,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async listJoinRequests(
    foundationId: string,
    actor: AuthUser,
    status?: FoundationJoinRequestStatus,
    page = 1,
    limit = 20,
  ) {
    await this.assertCanManageFoundation(foundationId, actor);

    const safePage = Number.isFinite(page) && page > 0 ? page : 1;
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const skip = (safePage - 1) * safeLimit;
    const where: Prisma.FoundationJoinRequestWhereInput = {
      foundationId,
      ...(status ? { status } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.foundationJoinRequest.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ createdAt: 'desc' }],
        include: {
          user: {
            select: {
              id: true,
              slug: true,
              blood: true,
              number: true,
              role: true,
              profile: {
                select: {
                  name: true,
                  division: true,
                  district: true,
                  thana: true,
                  isPublicProfile: true,
                  profileImage: true,
                },
              },
            },
          },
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
        },
      }),
      this.prisma.foundationJoinRequest.count({ where }),
    ]);

    return {
      items,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async listMemberInvites(
    foundationId: string,
    actor: AuthUser,
    status?: FoundationMemberInviteStatus,
    page = 1,
    limit = 20,
  ) {
    await this.assertCanManageFoundation(foundationId, actor);

    const safePage = Number.isFinite(page) && page > 0 ? page : 1;
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const skip = (safePage - 1) * safeLimit;
    const where: Prisma.FoundationMemberInviteWhereInput = {
      foundationId,
      ...(status ? { status } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.foundationMemberInvite.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ createdAt: 'desc' }],
        include: {
          inviter: {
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
          invitee: {
            select: {
              id: true,
              slug: true,
              blood: true,
              number: true,
              profile: {
                select: {
                  name: true,
                  division: true,
                  district: true,
                  thana: true,
                  isAvailable: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.foundationMemberInvite.count({ where }),
    ]);

    return {
      items,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async respondMemberInvite(
    inviteId: string,
    actor: AuthUser,
    status: FoundationMemberInviteStatus,
    note?: string,
  ) {
    if (
      status !== FoundationMemberInviteStatus.ACCEPTED &&
      status !== FoundationMemberInviteStatus.REJECTED
    ) {
      throw new BadRequestException(
        'Invite can be responded only as ACCEPTED or REJECTED.',
      );
    }

    const invite = await this.prisma.foundationMemberInvite.findUnique({
      where: { id: inviteId },
      select: {
        id: true,
        foundationId: true,
        inviteeId: true,
      },
    });

    if (!invite) {
      throw new NotFoundException('Member invite not found.');
    }

    if (invite.inviteeId !== actor.sub) {
      throw new ForbiddenException(
        'Only invited user can respond to this organization invite.',
      );
    }

    const normalizedNote = note?.trim();

    return this.prisma.$transaction(async (tx) => {
      const updatedInvite = await tx.foundationMemberInvite.update({
        where: { id: invite.id },
        data: {
          status,
          note: normalizedNote === undefined ? undefined : normalizedNote || null,
          respondedAt: new Date(),
        },
        include: {
          foundation: {
            select: {
              id: true,
              slug: true,
              name: true,
            },
          },
          inviter: {
            select: {
              id: true,
              slug: true,
            },
          },
          invitee: {
            select: {
              id: true,
              slug: true,
            },
          },
        },
      });

      if (status === FoundationMemberInviteStatus.ACCEPTED) {
        await tx.foundationMember.upsert({
          where: {
            foundationId_userId: {
              foundationId: invite.foundationId,
              userId: actor.sub,
            },
          },
          create: {
            foundationId: invite.foundationId,
            userId: actor.sub,
            role: FoundationRole.MEMBER,
          },
          update: {
            role: FoundationRole.MEMBER,
          },
        });
      }

      return updatedInvite;
    });
  }

  async cancelMemberInvite(
    foundationId: string,
    inviteId: string,
    actor: AuthUser,
  ) {
    await this.assertCanManageFoundation(foundationId, actor);

    const invite = await this.prisma.foundationMemberInvite.findFirst({
      where: {
        id: inviteId,
        foundationId,
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!invite) {
      throw new NotFoundException('Member invite not found.');
    }

    if (invite.status !== FoundationMemberInviteStatus.PENDING) {
      throw new BadRequestException(
        'Only pending invites can be cancelled.',
      );
    }

    return this.prisma.foundationMemberInvite.update({
      where: { id: invite.id },
      data: {
        status: FoundationMemberInviteStatus.CANCELLED,
        respondedAt: new Date(),
      },
    });
  }

  async reviewJoinRequest(
    requestId: string,
    actor: AuthUser,
    dto: ReviewFoundationJoinRequestDto,
  ) {
    if (
      dto.status !== FoundationJoinRequestStatus.APPROVED &&
      dto.status !== FoundationJoinRequestStatus.REJECTED
    ) {
      throw new BadRequestException(
        'Join request can be reviewed only as APPROVED or REJECTED.',
      );
    }

    const request = await this.prisma.foundationJoinRequest.findUnique({
      where: { id: requestId },
      include: {
        foundation: {
          select: { id: true },
        },
      },
    });

    if (!request) {
      throw new NotFoundException('Join request not found.');
    }

    await this.assertCanManageFoundation(request.foundationId, actor);

    const normalizedNote = dto.note?.trim();
    return this.prisma.$transaction(async (tx) => {
      const reviewed = await tx.foundationJoinRequest.update({
        where: { id: requestId },
        data: {
          status: dto.status,
          note: normalizedNote === undefined ? undefined : normalizedNote || null,
          reviewedBy: actor.sub,
          reviewedAt: new Date(),
        },
        include: {
          foundation: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
          user: {
            select: {
              id: true,
              slug: true,
            },
          },
        },
      });

      if (dto.status === FoundationJoinRequestStatus.APPROVED) {
        await tx.foundationMember.upsert({
          where: {
            foundationId_userId: {
              foundationId: request.foundationId,
              userId: request.userId,
            },
          },
          create: {
            foundationId: request.foundationId,
            userId: request.userId,
            role: FoundationRole.MEMBER,
          },
          update: {
            role: FoundationRole.MEMBER,
          },
        });
      }

      return reviewed;
    });
  }

  async cancelMyJoinRequest(
    requestId: string,
    actor: AuthUser,
  ) {
    const request = await this.prisma.foundationJoinRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        userId: true,
        status: true,
      },
    });

    if (!request) {
      throw new NotFoundException('Join request not found.');
    }

    if (request.userId !== actor.sub) {
      throw new ForbiddenException(
        'You can cancel only your own join request.',
      );
    }

    if (request.status !== FoundationJoinRequestStatus.PENDING) {
      throw new BadRequestException('Only pending join requests can be cancelled.');
    }

    return this.prisma.foundationJoinRequest.update({
      where: { id: request.id },
      data: {
        status: FoundationJoinRequestStatus.CANCELLED,
        reviewedBy: null,
        reviewedAt: null,
      },
      include: {
        foundation: {
          select: {
            id: true,
            slug: true,
            name: true,
          },
        },
      },
    });
  }

  async listMembers(foundationId: string, actor: AuthUser) {
    await this.assertCanViewMembers(foundationId, actor);

    return this.prisma.foundationMember.findMany({
      where: { foundationId },
      orderBy: [{ joinedAt: 'asc' }],
      include: {
        user: {
          select: {
            id: true,
            slug: true,
            email: true,
            number: true,
            role: true,
            blood: true,
            lastDonateDate: true,
            profile: {
              select: {
                name: true,
                profileImage: true,
                division: true,
                district: true,
                thana: true,
                address: true,
                isPublicProfile: true,
                isAvailable: true,
                totalDonated: true,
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
    });
  }

  async updateMemberRole(
    foundationId: string,
    memberId: string,
    role: FoundationRole,
    actor: AuthUser,
  ) {
    if (role === FoundationRole.OWNER) {
      throw new BadRequestException('Owner role cannot be assigned through this endpoint.');
    }

    const scope = await this.getManagementScope(foundationId, actor);

    const member = await this.prisma.foundationMember.findFirst({
      where: {
        id: memberId,
        foundationId,
      },
      select: {
        id: true,
        role: true,
        userId: true,
      },
    });

    if (!member) {
      throw new NotFoundException('Member not found in this organization.');
    }

    if (member.role === FoundationRole.OWNER) {
      throw new ForbiddenException('Owner role cannot be modified.');
    }

    if (
      !scope.isPlatformAdmin &&
      scope.actorRole === FoundationRole.ADMIN &&
      (member.role === FoundationRole.ADMIN || role === FoundationRole.ADMIN)
    ) {
      throw new ForbiddenException(
        'Organization admins can only manage regular members.',
      );
    }

    return this.prisma.foundationMember.update({
      where: { id: member.id },
      data: { role },
      include: {
        user: {
          select: {
            id: true,
            slug: true,
            email: true,
            number: true,
            blood: true,
            profile: {
              select: {
                name: true,
                profileImage: true,
              },
            },
          },
        },
      },
    });
  }

  async removeMember(
    foundationId: string,
    memberId: string,
    actor: AuthUser,
  ) {
    const scope = await this.getManagementScope(foundationId, actor);

    const member = await this.prisma.foundationMember.findFirst({
      where: {
        id: memberId,
        foundationId,
      },
      select: {
        id: true,
        role: true,
        userId: true,
      },
    });

    if (!member) {
      throw new NotFoundException('Member not found in this organization.');
    }

    if (member.role === FoundationRole.OWNER) {
      throw new ForbiddenException('Owner cannot be removed from organization.');
    }

    if (
      !scope.isPlatformAdmin &&
      scope.actorRole === FoundationRole.ADMIN &&
      member.role === FoundationRole.ADMIN
    ) {
      throw new ForbiddenException(
        'Organization admins can only remove regular members.',
      );
    }

    await this.prisma.foundationMember.delete({
      where: { id: member.id },
    });

    return {
      id: member.id,
      removed: true,
      foundationId,
      userId: member.userId,
    };
  }

  async getOrganizationDashboard(foundationId: string, actor: AuthUser) {
    await this.assertCanViewMembers(foundationId, actor);

    const [foundationWithCampaigns, membersCount, branchStats, inventoryRows] =
      await Promise.all([
        this.prisma.foundation.findUnique({
          where: { id: foundationId },
          select: {
            id: true,
            slug: true,
            name: true,
            logo: true,
            division: true,
            district: true,
            thana: true,
            isVerified: true,
            createdAt: true,
            campaigns: {
              orderBy: [{ createdAt: 'desc' }],
              take: 5,
            },
          },
        }),
        this.prisma.foundationMember.count({
          where: { foundationId },
        }),
        this.prisma.branch.aggregate({
          where: { foundationId },
          _count: { _all: true },
        }),
        this.prisma.bloodInventory.findMany({
          where: {
            branch: {
              foundationId,
            },
          },
          select: {
            bloodGroup: true,
            units: true,
          },
        }),
      ]);

    if (!foundationWithCampaigns) {
      throw new NotFoundException('Foundation not found.');
    }
    const { campaigns, ...foundation } = foundationWithCampaigns;

    const byBlood = new Map<string, number>();
    for (const row of inventoryRows) {
      byBlood.set(row.bloodGroup, (byBlood.get(row.bloodGroup) ?? 0) + row.units);
    }

    return {
      foundation,
      summary: {
        membersCount,
        branchesCount: branchStats._count._all,
        inventoryUnitsTotal: inventoryRows.reduce(
          (sum: number, row: { units: number }) => sum + row.units,
          0,
        ),
        activeCampaigns: campaigns.filter(
          (item) => item.status === 'ACTIVE',
        ).length,
      },
      inventoryByBloodGroup: Array.from(byBlood.entries()).map(([bloodGroup, units]) => ({
        bloodGroup,
        units,
      })),
      recentCampaigns: campaigns,
    };
  }

  async listOrganizationDonors(
    foundationId: string,
    actor: AuthUser,
    q?: string,
    blood?: BloodGroup,
    availability: 'ALL' | 'AVAILABLE' | 'UNAVAILABLE' = 'ALL',
    division?: string,
    district?: string,
    thana?: string,
    lastDonation?: LastDonationFilter,
    donationEligibility?: DonationEligibilityFilter,
    lastDonationFrom?: string,
    lastDonationTo?: string,
    page = 1,
    limit = 20,
  ) {
    await this.assertCanViewMembers(foundationId, actor);

    const safePage = Number.isFinite(page) && page > 0 ? page : 1;
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const skip = (safePage - 1) * safeLimit;
    const normalizedQ = q?.trim();
    const andWhere = [
      this.buildLastDonationCondition(lastDonation),
      this.buildDonationEligibilityCondition(donationEligibility),
      this.buildLastDonationRangeCondition(lastDonationFrom, lastDonationTo),
    ].filter(Boolean) as Prisma.UserWhereInput[];
    const profileIs: Prisma.UserProfileWhereInput = {
      ...(division ? { division } : {}),
      ...(district ? { district } : {}),
      ...(thana ? { thana } : {}),
      ...(availability === 'AVAILABLE'
        ? { isAvailable: true }
        : availability === 'UNAVAILABLE'
          ? { isAvailable: false }
          : {}),
    };

    const where: Prisma.FoundationMemberWhereInput = {
      foundationId,
      user: {
        ...(blood ? { blood } : {}),
        ...(Object.keys(profileIs).length
          ? {
              profile: {
                is: profileIs,
              },
            }
          : {}),
        ...(normalizedQ
          ? {
              OR: [
                {
                  slug: {
                    contains: normalizedQ,
                    mode: 'insensitive',
                  },
                },
                {
                  profile: {
                    is: {
                      name: {
                        contains: normalizedQ,
                        mode: 'insensitive',
                      },
                    },
                  },
                },
              ],
            }
          : {}),
        ...(andWhere.length ? { AND: andWhere } : {}),
      },
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.foundationMember.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ joinedAt: 'desc' }],
        include: {
          user: {
            select: {
              id: true,
              slug: true,
              blood: true,
              role: true,
              number: true,
              lastDonateDate: true,
              profile: {
                select: {
                  name: true,
                  profileImage: true,
                  division: true,
                  district: true,
                  thana: true,
                  isAvailable: true,
                  isPublicProfile: true,
                  totalDonated: true,
                },
              },
              _count: {
                select: {
                  donationHistoryAsDonor: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.foundationMember.count({ where }),
    ]);

    return {
      items,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async listInviteCandidates(
    foundationId: string,
    actor: AuthUser,
    q?: string,
    page = 1,
    limit = 20,
  ) {
    await this.assertCanManageFoundation(foundationId, actor);

    const safePage = Number.isFinite(page) && page > 0 ? page : 1;
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const skip = (safePage - 1) * safeLimit;
    const normalizedQ = q?.trim();

    const where: Prisma.UserWhereInput = {
      isActive: true,
      isBanned: false,
      foundationMemberships: {
        none: {
          foundationId,
        },
      },
      foundationMemberInvitesReceived: {
        none: {
          foundationId,
          status: FoundationMemberInviteStatus.PENDING,
        },
      },
      ...(normalizedQ
        ? {
            OR: [
              {
                slug: {
                  contains: normalizedQ,
                  mode: 'insensitive',
                },
              },
              {
                profile: {
                  is: {
                    name: {
                      contains: normalizedQ,
                      mode: 'insensitive',
                    },
                  },
                },
              },
              {
                email: {
                  contains: normalizedQ,
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: [{ createdAt: 'desc' }],
        select: {
          id: true,
          slug: true,
          email: true,
          blood: true,
          profile: {
            select: {
              name: true,
              division: true,
              district: true,
              isAvailable: true,
              profileImage: true,
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async createCampaign(
    foundationId: string,
    actor: AuthUser,
    dto: CreateFoundationCampaignDto,
  ) {
    await this.assertCanManageFoundation(foundationId, actor);

    const startsAt = new Date(dto.startsAt);
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
    if (endsAt && endsAt.getTime() < startsAt.getTime()) {
      throw new BadRequestException('Campaign end date must be after start date.');
    }

    const updatedFoundation = await this.prisma.foundation.update({
      where: { id: foundationId },
      data: {
        campaigns: {
          create: {
            creatorId: actor.sub,
            title: dto.title,
            description: dto.description,
            targetUnits: dto.targetUnits,
            startsAt,
            endsAt,
            isPublic: dto.isPublic ?? true,
          },
        },
      },
      select: {
        campaigns: {
          orderBy: [{ createdAt: 'desc' }],
          take: 1,
          include: {
            creator: {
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
    });

    const campaign = updatedFoundation.campaigns[0];
    if (!campaign) {
      throw new BadRequestException('Could not create campaign.');
    }

    return campaign;
  }

  async listCampaigns(
    foundationId: string,
    actor: AuthUser,
    status?: FoundationCampaignStatusValue,
    page = 1,
    limit = 20,
  ) {
    await this.assertCanViewMembers(foundationId, actor);

    const safePage = Number.isFinite(page) && page > 0 ? page : 1;
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const skip = (safePage - 1) * safeLimit;
    const [itemsScope, countScope] = await Promise.all([
      this.prisma.foundation.findUnique({
        where: { id: foundationId },
        select: {
          campaigns: {
            where: {
              ...(status ? { status } : {}),
            },
            skip,
            take: safeLimit,
            orderBy: [{ createdAt: 'desc' }],
            include: {
              creator: {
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
      this.prisma.foundation.findUnique({
        where: { id: foundationId },
        select: {
          campaigns: {
            where: {
              ...(status ? { status } : {}),
            },
            select: { id: true },
          },
        },
      }),
    ]);

    const items = itemsScope?.campaigns ?? [];
    const total = countScope?.campaigns.length ?? 0;

    return {
      items,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async updateCampaign(
    campaignId: string,
    actor: AuthUser,
    dto: UpdateFoundationCampaignDto,
  ) {
    const scope = await this.prisma.foundation.findFirst({
      where: {
        campaigns: {
          some: {
            id: campaignId,
          },
        },
      },
      select: {
        id: true,
        campaigns: {
          where: { id: campaignId },
          take: 1,
          select: {
            id: true,
            startsAt: true,
          },
        },
      },
    });

    const existing = scope?.campaigns[0];
    if (!scope || !existing) {
      throw new NotFoundException('Campaign not found.');
    }

    await this.assertCanManageFoundation(scope.id, actor);

    const startsAt = dto.startsAt ? new Date(dto.startsAt) : existing.startsAt;
    const endsAt =
      dto.endsAt !== undefined
        ? dto.endsAt
          ? new Date(dto.endsAt)
          : null
        : undefined;
    const effectiveEndsAt = endsAt === undefined ? undefined : endsAt;
    if (effectiveEndsAt && effectiveEndsAt.getTime() < startsAt.getTime()) {
      throw new BadRequestException('Campaign end date must be after start date.');
    }

    await this.prisma.foundation.update({
      where: { id: scope.id },
      data: {
        campaigns: {
          update: {
            where: { id: campaignId },
            data: {
              title: dto.title,
              description: dto.description,
              targetUnits: dto.targetUnits,
              collectedUnits: dto.collectedUnits,
              startsAt: dto.startsAt ? startsAt : undefined,
              endsAt: effectiveEndsAt,
              status: dto.status,
              isPublic: dto.isPublic,
            },
          },
        },
      },
    });

    const updatedScope = await this.prisma.foundation.findUnique({
      where: { id: scope.id },
      select: {
        campaigns: {
          where: { id: campaignId },
          take: 1,
          include: {
            creator: {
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
    });

    const updatedCampaign = updatedScope?.campaigns[0];
    if (!updatedCampaign) {
      throw new NotFoundException('Campaign not found after update.');
    }

    return updatedCampaign;
  }

  async remove(id: string, actor: AuthUser) {
    const foundation = await this.getScopedFoundationById(id, actor);

    const branchCount = await this.prisma.branch.count({
      where: { foundationId: foundation.id },
    });
    if (branchCount > 0) {
      throw new BadRequestException(
        'Cannot delete foundation with existing branches. Delete branches first.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.foundationMember.deleteMany({
        where: { foundationId: foundation.id },
      });
      await tx.foundation.delete({
        where: { id: foundation.id },
      });
    });

    return {
      id: foundation.id,
      deleted: true,
    };
  }

  private async getScopedFoundationById(id: string, actor: AuthUser) {
    const foundation = await this.prisma.foundation.findUnique({
      where: { id },
      include: {
        members: true,
        branches: true,
      },
    });

    if (!foundation) {
      throw new NotFoundException('Foundation not found.');
    }

    if (!this.isPlatformAdmin(actor.role)) {
      const membership = foundation.members.find(
        (member) =>
          member.userId === actor.sub &&
          (member.role === FoundationRole.OWNER ||
            member.role === FoundationRole.ADMIN),
      );

      if (!membership) {
        throw new ForbiddenException(
          'You can access only organizations where you are owner/admin.',
        );
      }
    }

    return foundation;
  }

  private async assertCanManageFoundation(
    foundationId: string,
    actor: AuthUser,
  ): Promise<void> {
    if (this.isPlatformAdmin(actor.role)) {
      return;
    }

    const membership = await this.prisma.foundationMember.findFirst({
      where: {
        foundationId,
        userId: actor.sub,
        role: {
          in: [FoundationRole.OWNER, FoundationRole.ADMIN],
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new ForbiddenException(
        'Only organization owner/admin can manage join requests.',
      );
    }
  }

  private async getManagementScope(
    foundationId: string,
    actor: AuthUser,
  ): Promise<{
    isPlatformAdmin: boolean;
    actorRole: FoundationRole | null;
  }> {
    if (this.isPlatformAdmin(actor.role)) {
      return {
        isPlatformAdmin: true,
        actorRole: null,
      };
    }

    const membership = await this.prisma.foundationMember.findFirst({
      where: {
        foundationId,
        userId: actor.sub,
        role: {
          in: [FoundationRole.OWNER, FoundationRole.ADMIN],
        },
      },
      select: { role: true },
    });

    if (!membership) {
      throw new ForbiddenException(
        'Only organization owner/admin can manage members.',
      );
    }

    return {
      isPlatformAdmin: false,
      actorRole: membership.role,
    };
  }

  private async assertCanViewMembers(
    foundationId: string,
    actor: AuthUser,
  ): Promise<void> {
    if (this.isPlatformAdmin(actor.role)) {
      return;
    }

    const membership = await this.prisma.foundationMember.findFirst({
      where: {
        foundationId,
        userId: actor.sub,
      },
      select: { id: true },
    });

    if (!membership) {
      throw new ForbiddenException(
        'Only organization members can view this member directory.',
      );
    }
  }

  private isPlatformAdmin(role: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    );
  }

  private rethrowKnownErrors(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new BadRequestException('A unique field already exists (slug/email).');
      }

      if (error.code === 'P2003') {
        throw new BadRequestException('Invalid relation reference in request payload.');
      }
    }

    throw error;
  }

  private parseDateOnlyOrThrow(value: string, fieldName: string): Date {
    const normalized = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
      throw new BadRequestException(
        `Invalid ${fieldName}. Use YYYY-MM-DD format.`,
      );
    }

    const parsed = new Date(`${normalized}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(
        `Invalid ${fieldName}. Use YYYY-MM-DD format.`,
      );
    }

    return parsed;
  }

  private buildLastDonationCondition(
    filter: LastDonationFilter | undefined,
  ): Prisma.UserWhereInput | undefined {
    const now = new Date();

    if (!filter || filter === 'ALL') {
      return undefined;
    }

    if (filter === 'NEVER') {
      return { lastDonateDate: null };
    }

    if (filter === 'WITHIN_3M') {
      return { lastDonateDate: { gte: this.shiftMonths(now, -3) } };
    }

    if (filter === 'WITHIN_6M') {
      return { lastDonateDate: { gte: this.shiftMonths(now, -6) } };
    }

    if (filter === 'WITHIN_12M') {
      return { lastDonateDate: { gte: this.shiftMonths(now, -12) } };
    }

    if (filter === 'OVER_12M') {
      return { lastDonateDate: { lt: this.shiftMonths(now, -12) } };
    }

    return undefined;
  }

  private buildDonationEligibilityCondition(
    filter: DonationEligibilityFilter | undefined,
  ): Prisma.UserWhereInput | undefined {
    if (!filter || filter === 'ALL') {
      return undefined;
    }

    const cutoff = this.shiftDays(new Date(), -90);
    if (filter === 'ELIGIBLE_NOW') {
      return {
        OR: [{ lastDonateDate: null }, { lastDonateDate: { lte: cutoff } }],
      };
    }

    return { lastDonateDate: { gt: cutoff } };
  }

  private buildLastDonationRangeCondition(
    fromText: string | undefined,
    toText: string | undefined,
  ): Prisma.UserWhereInput | undefined {
    const from = fromText?.trim();
    const to = toText?.trim();

    if (!from && !to) {
      return undefined;
    }

    const fromDate = from
      ? this.parseDateOnlyOrThrow(from, 'lastDonationFrom')
      : undefined;
    const toDate = to
      ? this.parseDateOnlyOrThrow(to, 'lastDonationTo')
      : undefined;

    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException(
        'lastDonationFrom cannot be later than lastDonationTo.',
      );
    }

    const dateFilter: Prisma.DateTimeNullableFilter = {};
    if (fromDate) {
      dateFilter.gte = fromDate;
    }
    if (toDate) {
      const nextDay = new Date(toDate);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      dateFilter.lt = nextDay;
    }

    return { lastDonateDate: dateFilter };
  }

  private shiftMonths(base: Date, amount: number): Date {
    const next = new Date(base);
    next.setMonth(next.getMonth() + amount);
    return next;
  }

  private shiftDays(base: Date, amount: number): Date {
    const next = new Date(base);
    next.setDate(next.getDate() + amount);
    return next;
  }

  private sanitizePublicMemberLimit(value: number): number {
    if (!Number.isFinite(value)) {
      return 8;
    }

    const normalized = Math.trunc(value);
    return Math.min(10, Math.max(5, normalized));
  }

  private sanitizePublicBranchLimit(value: number): number {
    if (!Number.isFinite(value)) {
      return 6;
    }

    const normalized = Math.trunc(value);
    return Math.min(20, Math.max(3, normalized));
  }
}

