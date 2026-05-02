import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BloodGroup,
  BloodRequestStatus,
  Prisma,
  UrgencyLevel,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { JobsService } from '../jobs/jobs.service';
import { CreateBloodRequestDto } from './dto/create-blood-request.dto';
import { UpdateManualHospitalDto } from './dto/update-manual-hospital.dto';
import { UpdateBloodRequestDto } from './dto/update-blood-request.dto';

type BloodRequestListOptions = {
  mine?: boolean;
  statuses?: BloodRequestStatus[];
  blood?: BloodGroup;
  urgency?: UrgencyLevel;
  division?: string;
  district?: string;
  search?: string;
  page: number;
  limit: number;
};

const RARE_GROUPS: BloodGroup[] = [
  BloodGroup.AB_NEG,
  BloodGroup.O_NEG,
  BloodGroup.B_NEG,
];

@Injectable()
export class BloodRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobsService: JobsService,
    private readonly realtimeService: RealtimeService,
  ) {}

  async create(dto: CreateBloodRequestDto, actor: AuthUser) {
    await this.ensureUserExists(actor.sub);
    let hospitalIsVerified = false;

    if (dto.branchId) {
      await this.ensureBranchExists(dto.branchId);
    }

    if (dto.hospitalId) {
      const hospital = await this.ensureHospitalExists(dto.hospitalId);
      hospitalIsVerified = hospital.isVerified;
    }

    try {
      const created = await this.createWithUniqueSlug(
        dto,
        actor.sub,
        hospitalIsVerified,
      );

      if (created.status === BloodRequestStatus.ACTIVE) {
        await this.jobsService.enqueueUrgencyScore(created.id);
        await this.jobsService.enqueueAlertDispatch(created.id, false);
      }

      const result = await this.findById(created.id, actor);
      this.emitRequestUpdated(result.id, {
        status: result.status,
        reason:
          result.status === BloodRequestStatus.PENDING
            ? 'Request created and pending admin approval.'
            : 'Request created.',
      });
      this.realtimeService.emitToUser(actor.sub, 'blood_request.created', {
        requestId: result.id,
        status: result.status,
      });

      return result;
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async list(actor: AuthUser | undefined, options: BloodRequestListOptions) {
    const andFilters: Prisma.BloodRequestWhereInput[] = [];

    if (options.division || options.district) {
      andFilters.push({
        OR: [
          {
            hospital: {
              is: {
                division: options.division,
                district: options.district,
              },
            },
          },
          {
            branch: {
              is: {
                division: options.division,
                district: options.district,
              },
            },
          },
        ],
      });
    }

    if (options.search) {
      andFilters.push({
        OR: [
          { title: { contains: options.search, mode: 'insensitive' } },
          { name: { contains: options.search, mode: 'insensitive' } },
          { contact: { contains: options.search, mode: 'insensitive' } },
          { hospitalName: { contains: options.search, mode: 'insensitive' } },
          { patientProblem: { contains: options.search, mode: 'insensitive' } },
          {
            hospital: {
              is: {
                name: { contains: options.search, mode: 'insensitive' },
              },
            },
          },
        ],
      });
    }

    const where: Prisma.BloodRequestWhereInput = {
      creatorId: options.mine ? actor?.sub : undefined,
      status:
        options.statuses && options.statuses.length > 0
          ? { in: options.statuses }
          : undefined,
      blood: options.blood,
      urgencyLevel: options.urgency,
      AND: andFilters.length > 0 ? andFilters : undefined,
    };

    if (!options.mine && !this.isAdmin(actor?.role)) {
      where.NOT = [
        {
          status: BloodRequestStatus.PENDING,
        },
      ];
    }

    const [total, data] = await this.prisma.$transaction([
      this.prisma.bloodRequest.count({ where }),
      this.prisma.bloodRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (options.page - 1) * options.limit,
        take: options.limit,
        include: this.includeConfig(),
      }),
    ]);

    return {
      data,
      meta: {
        page: options.page,
        limit: options.limit,
        total,
        totalPages: total > 0 ? Math.ceil(total / options.limit) : 0,
      },
    };
  }

  async findById(id: string, actor?: AuthUser) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id },
      include: this.includeConfig(),
    });

    if (!request) {
      throw new NotFoundException('Blood request not found.');
    }

    if (
      this.isManualHospitalApprovalPending({
        status: request.status,
        hospitalId: request.hospitalId,
        hospitalIsVerified: request.hospital?.isVerified,
      }) &&
      !this.canViewManualPendingRequest(request.creatorId, actor)
    ) {
      throw new NotFoundException('Blood request not found.');
    }

    return request;
  }

  async update(id: string, dto: UpdateBloodRequestDto, actor: AuthUser) {
    const existing = await this.findById(id, actor);
    this.assertCanMutate(existing.creatorId, actor);

    if (
      dto.status === BloodRequestStatus.ACTIVE &&
      existing.status === BloodRequestStatus.PENDING &&
      (!existing.hospitalId || existing.hospital?.isVerified === false) &&
      !this.isAdmin(actor.role)
    ) {
      throw new ForbiddenException(
        'Admin approval is required to publish a manual-hospital request.',
      );
    }

    if (dto.branchId) {
      await this.ensureBranchExists(dto.branchId);
    }

    if (dto.hospitalId) {
      await this.ensureHospitalExists(dto.hospitalId);
    }

    try {
      if (
        dto.status === BloodRequestStatus.ACTIVE &&
        this.isAdmin(actor.role) &&
        existing.hospitalId &&
        existing.hospital?.isVerified === false
      ) {
        await this.prisma.hospital.update({
          where: { id: existing.hospitalId },
          data: {
            isVerified: true,
            verifiedBy: actor.sub,
          },
        });
      }

      const updated = await this.prisma.bloodRequest.update({
        where: { id },
        data: {
          slug: dto.slug,
          title: dto.title,
          blood: dto.blood,
          quantity: dto.quantity,
          name: dto.name,
          gender: dto.gender,
          contact: dto.contact,
          hospitalId: dto.hospitalId,
          hospitalName: dto.hospitalName,
          branchId: dto.branchId,
          latitude: dto.latitude,
          longitude: dto.longitude,
          patientProblem: dto.patientProblem,
          dateTime: dto.dateTime ? new Date(dto.dateTime) : undefined,
          image: dto.image,
          urgencyLevel: dto.urgencyLevel,
          status: dto.status,
          isRareGroup: dto.blood ? RARE_GROUPS.includes(dto.blood) : undefined,
        },
        include: this.includeConfig(),
      });

      if (updated.status === BloodRequestStatus.ACTIVE) {
        await this.jobsService.enqueueUrgencyScore(updated.id);
        if (!updated.tier1AlertSent) {
          await this.jobsService.enqueueAlertDispatch(updated.id, false);
        }
      }

      const result = await this.findById(updated.id, actor);
      this.emitRequestUpdated(result.id, {
        status: result.status,
        reason: 'Request updated.',
      });

      if (existing.status !== result.status) {
        this.emitRequestStatusChanged(result.id, result.status, {
          previousStatus: existing.status,
          reason: 'Request status updated.',
        });
      }

      return result;
    } catch (error) {
      this.rethrowKnownErrors(error);
    }
  }

  async remove(id: string, actor: AuthUser) {
    const existing = await this.prisma.bloodRequest.findUnique({
      where: { id },
      select: {
        id: true,
        creatorId: true,
        _count: {
          select: {
            donors: true,
            alertLogs: true,
            urgencyLogs: true,
            socialKits: true,
            metaAdTriggers: true,
            donationHistory: true,
            followUps: true,
            qrScans: true,
          },
        },
      },
    });

    if (!existing) {
      throw new NotFoundException('Blood request not found.');
    }

    this.assertCanMutate(existing.creatorId, actor);

    const hasDependencies =
      existing._count.donors > 0 ||
      existing._count.alertLogs > 0 ||
      existing._count.urgencyLogs > 0 ||
      existing._count.socialKits > 0 ||
      existing._count.metaAdTriggers > 0 ||
      existing._count.donationHistory > 0 ||
      existing._count.followUps > 0 ||
      existing._count.qrScans > 0;

    if (hasDependencies) {
      throw new BadRequestException(
        'Cannot delete blood request with dependent logs, donations, or related records.',
      );
    }

    await this.prisma.bloodRequest.delete({
      where: { id },
    });

    this.realtimeService.emitToRequest(id, 'request.deleted', {
      requestId: id,
      deleted: true,
      at: new Date().toISOString(),
    });
    this.realtimeService.emitToUser(existing.creatorId, 'blood_request.deleted', {
      requestId: id,
      deleted: true,
    });

    return {
      id,
      deleted: true,
    };
  }

  async listPendingManualHospitalRequests(options: { page: number; limit: number }) {
    const where: Prisma.BloodRequestWhereInput = {
      status: BloodRequestStatus.PENDING,
      OR: [
        { hospitalId: null },
        {
          hospital: {
            is: {
              isVerified: false,
            },
          },
        },
      ],
    };

    const [total, data] = await this.prisma.$transaction([
      this.prisma.bloodRequest.count({ where }),
      this.prisma.bloodRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (options.page - 1) * options.limit,
        take: options.limit,
        include: this.includeConfig(),
      }),
    ]);

    return {
      data,
      meta: {
        page: options.page,
        limit: options.limit,
        total,
        totalPages: total > 0 ? Math.ceil(total / options.limit) : 0,
      },
    };
  }

  async approveManualHospitalRequest(id: string, actor: AuthUser) {
    this.assertAdmin(actor);

    const request = await this.prisma.bloodRequest.findUnique({
      where: { id },
      include: this.includeConfig(),
    });

    if (!request) {
      throw new NotFoundException('Blood request not found.');
    }

    if (
      request.status !== BloodRequestStatus.PENDING
    ) {
      throw new BadRequestException(
        'This request is not pending approval.',
      );
    }

    if (!request.hospitalId) {
      throw new BadRequestException(
        'Select a real hospital before publishing this request.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (request.hospitalId && request.hospital && !request.hospital.isVerified) {
        await tx.hospital.update({
          where: { id: request.hospitalId },
          data: {
            isVerified: true,
            verifiedBy: actor.sub,
          },
        });
      }

      return tx.bloodRequest.update({
        where: { id: request.id },
        data: {
          status: BloodRequestStatus.ACTIVE,
        },
        include: this.includeConfig(),
      });
    });

    await this.jobsService.enqueueUrgencyScore(updated.id);
    if (!updated.tier1AlertSent) {
      await this.jobsService.enqueueAlertDispatch(updated.id, false);
    }

    this.emitRequestUpdated(updated.id, {
      status: updated.status,
      reason: 'Admin approved manual-hospital request.',
    });
    this.emitRequestStatusChanged(updated.id, updated.status, {
      previousStatus: request.status,
      reason: 'Admin approved manual-hospital request.',
      approvedBy: actor.sub,
    });

    return updated;
  }

  async updateManualHospital(
    id: string,
    dto: UpdateManualHospitalDto,
    actor: AuthUser,
  ) {
    this.assertAdmin(actor);

    const request = await this.prisma.bloodRequest.findUnique({
      where: { id },
      include: this.includeConfig(),
    });

    if (!request) {
      throw new NotFoundException('Blood request not found.');
    }

    if (
      !this.isManualHospitalApprovalPending({
        status: request.status,
        hospitalId: request.hospitalId,
        hospitalIsVerified: request.hospital?.isVerified,
      })
    ) {
      throw new BadRequestException(
        'Hospital can be changed only for pending manual-hospital requests.',
      );
    }

    const nextHospitalName = dto.hospitalName.trim();
    if (!nextHospitalName || nextHospitalName === request.hospitalName) {
      return request;
    }

    const updated = await this.prisma.bloodRequest.update({
      where: { id: request.id },
      data: {
        hospitalName: nextHospitalName,
      },
      include: this.includeConfig(),
    });

    this.emitRequestUpdated(updated.id, {
      status: updated.status,
      reason: 'Admin updated manual-hospital name.',
    });

    return updated;
  }

  private async ensureUserExists(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('Creator user does not exist.');
    }
  }

  private async ensureBranchExists(branchId: string): Promise<void> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true },
    });

    if (!branch) {
      throw new NotFoundException('Branch does not exist.');
    }
  }

  private async ensureHospitalExists(
    hospitalId: string,
  ): Promise<{ id: string; isVerified: boolean }> {
    const hospital = await this.prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { id: true, isVerified: true },
    });

    if (!hospital) {
      throw new NotFoundException('Hospital does not exist.');
    }

    return hospital;
  }

  private assertCanMutate(creatorId: string, actor: AuthUser): void {
    if (creatorId === actor.sub || this.isAdmin(actor.role)) {
      return;
    }

    throw new ForbiddenException(
      'You can update or delete only your own blood requests.',
    );
  }

  private isAdmin(role?: UserRole): boolean {
    return (
      role === UserRole.SUPER_ADMIN ||
      role === UserRole.ADMIN_SYSTEM ||
      role === UserRole.ADMIN_BF
    );
  }

  private assertAdmin(actor: AuthUser): void {
    if (this.isAdmin(actor.role)) {
      return;
    }

    throw new ForbiddenException('Only admin users can perform this action.');
  }

  private isManualHospitalApprovalPending(input: {
    status: BloodRequestStatus;
    hospitalId: string | null;
    hospitalIsVerified?: boolean | null;
  }): boolean {
    return (
      input.status === BloodRequestStatus.PENDING &&
      (!input.hospitalId || input.hospitalIsVerified === false)
    );
  }

  private canViewManualPendingRequest(
    creatorId: string,
    actor?: AuthUser,
  ): boolean {
    if (!actor) {
      return false;
    }

    return actor.sub === creatorId || this.isAdmin(actor.role);
  }

  private includeConfig(): Prisma.BloodRequestInclude {
    return {
      creator: {
        select: {
          id: true,
        },
      },
      branch: true,
      hospital: true,
      _count: {
        select: {
          donors: true,
          alertLogs: true,
        },
      },
    };
  }

  private async createWithUniqueSlug(
    dto: CreateBloodRequestDto,
    creatorId: string,
    hospitalIsVerified: boolean,
  ) {
    const baseSlug = this.normalizeRequestSlug(dto.slug);
    const maxAttempts = 8;
    const requiresHospitalApproval = !dto.hospitalId || !hospitalIsVerified;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const candidateSlug = this.buildSlugCandidate(baseSlug, attempt);

      try {
        return await this.prisma.bloodRequest.create({
          data: {
            slug: candidateSlug,
            title: dto.title,
            blood: dto.blood,
            quantity: dto.quantity,
            name: dto.name,
            gender: dto.gender,
            contact: dto.contact,
            hospitalId: dto.hospitalId,
            hospitalName: dto.hospitalName,
            branchId: dto.branchId,
            latitude: dto.latitude,
            longitude: dto.longitude,
            patientProblem: dto.patientProblem,
            dateTime: new Date(dto.dateTime),
            image: dto.image ?? [],
            urgencyLevel: dto.urgencyLevel,
            isRareGroup: RARE_GROUPS.includes(dto.blood),
            status: requiresHospitalApproval
              ? BloodRequestStatus.PENDING
              : BloodRequestStatus.ACTIVE,
            creatorId,
          },
          include: this.includeConfig(),
        });
      } catch (error) {
        if (this.isUniqueConstraintError(error)) {
          continue;
        }

        throw error;
      }
    }

    throw new BadRequestException(
      'Could not generate a unique request slug. Please try again.',
    );
  }

  private normalizeRequestSlug(slug: string): string {
    const normalized = slug
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);

    if (normalized.length >= 3) {
      return normalized;
    }

    return `request-${Date.now().toString(36)}`;
  }

  private buildSlugCandidate(baseSlug: string, attempt: number): string {
    if (attempt === 0) {
      return baseSlug;
    }

    const suffix = Math.random().toString(36).slice(2, 8);
    const maxBaseLength = 80 - suffix.length - 1;
    const trimmedBase = baseSlug.slice(0, maxBaseLength).replace(/-+$/g, '');
    const safeBase = trimmedBase.length >= 3 ? trimmedBase : 'request';

    return `${safeBase}-${suffix}`;
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  private rethrowKnownErrors(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        throw new BadRequestException('A unique field already exists (likely slug).');
      }

      if (error.code === 'P2003') {
        throw new BadRequestException('Invalid relation reference in request payload.');
      }
    }

    throw error;
  }

  /**
   * Manually transition a blood request's status with validation.
   * Allowed transitions:
   *   PENDING → ACTIVE | CANCELLED
   *   ACTIVE  → MATCHED | CANCELLED | EXPIRED
   *   MATCHED → CONFIRMED | CANCELLED | EXPIRED | ACTIVE (re-open)
   *   CONFIRMED → FULFILLED | CANCELLED | EXPIRED | MATCHED (revert)
   */
  async transitionStatus(
    id: string,
    newStatus: BloodRequestStatus,
    actor: AuthUser,
    reason?: string,
  ) {
    const request = await this.prisma.bloodRequest.findUnique({
      where: { id },
      select: { id: true, status: true, creatorId: true },
    });

    if (!request) {
      throw new NotFoundException('Blood request not found.');
    }

    // Only admins/staff or the creator can transition status
    const isCreator = actor.sub === request.creatorId;
    const isAdminOrStaff =
      this.isAdmin(actor.role) ||
      actor.role === UserRole.BRANCH_MANAGER ||
      actor.role === UserRole.BRANCH_STAFF;

    if (!isCreator && !isAdminOrStaff) {
      throw new ForbiddenException('You cannot change this request status.');
    }

    // Validate transition
    const VALID_TRANSITIONS: Record<BloodRequestStatus, BloodRequestStatus[]> = {
      [BloodRequestStatus.PENDING]: [
        BloodRequestStatus.ACTIVE,
        BloodRequestStatus.CANCELLED,
      ],
      [BloodRequestStatus.ACTIVE]: [
        BloodRequestStatus.MATCHED,
        BloodRequestStatus.CANCELLED,
        BloodRequestStatus.EXPIRED,
      ],
      [BloodRequestStatus.MATCHED]: [
        BloodRequestStatus.CONFIRMED,
        BloodRequestStatus.ACTIVE,
        BloodRequestStatus.CANCELLED,
        BloodRequestStatus.EXPIRED,
      ],
      [BloodRequestStatus.CONFIRMED]: [
        BloodRequestStatus.FULFILLED,
        BloodRequestStatus.MATCHED,
        BloodRequestStatus.CANCELLED,
        BloodRequestStatus.EXPIRED,
      ],
      [BloodRequestStatus.FULFILLED]: [],
      [BloodRequestStatus.CANCELLED]: [BloodRequestStatus.ACTIVE],
      [BloodRequestStatus.EXPIRED]: [BloodRequestStatus.ACTIVE],
    };

    const allowed = VALID_TRANSITIONS[request.status] ?? [];
    if (!allowed.includes(newStatus)) {
      throw new BadRequestException(
        `Cannot transition from ${request.status} to ${newStatus}. Allowed: ${allowed.join(', ') || 'none'}`,
      );
    }

    // Only admins can re-open cancelled/expired requests
    if (
      (request.status === BloodRequestStatus.CANCELLED ||
        request.status === BloodRequestStatus.EXPIRED) &&
      newStatus === BloodRequestStatus.ACTIVE &&
      !this.isAdmin(actor.role)
    ) {
      throw new ForbiddenException('Only admins can re-open a closed request.');
    }

    const previousStatus = request.status;
    const updated = await this.prisma.bloodRequest.update({
      where: { id },
      data: { status: newStatus },
      include: this.includeConfig(),
    });

    // If transitioning to ACTIVE, trigger urgency scoring and alert dispatch
    if (newStatus === BloodRequestStatus.ACTIVE) {
      await this.jobsService.enqueueUrgencyScore(updated.id);
      if (!updated.tier1AlertSent) {
        await this.jobsService.enqueueAlertDispatch(updated.id, false);
      }
    }

    const result = await this.findById(updated.id, actor);
    this.emitRequestUpdated(result.id, {
      status: result.status,
      reason: reason ?? `Status changed from ${previousStatus} to ${newStatus}.`,
    });
    this.emitRequestStatusChanged(result.id, result.status, {
      previousStatus,
      reason: reason ?? `Status changed from ${previousStatus} to ${newStatus}.`,
    });

    return result;
  }

  private emitRequestUpdated(
    requestId: string,
    payload: {
      status: BloodRequestStatus;
      reason: string;
    },
  ) {
    this.realtimeService.emitToRequest(requestId, 'request.updated', {
      requestId,
      status: payload.status,
      reason: payload.reason,
      at: new Date().toISOString(),
    });
  }

  private emitRequestStatusChanged(
    requestId: string,
    status: BloodRequestStatus,
    extra?: Record<string, unknown>,
  ) {
    this.realtimeService.emitToRequest(requestId, 'request.status.changed', {
      requestId,
      status,
      at: new Date().toISOString(),
      ...(extra ?? {}),
    });
  }
}
