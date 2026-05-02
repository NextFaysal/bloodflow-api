import {
  BloodGroup,
  BloodRequestStatus,
  UrgencyLevel,
  UserRole,
} from "@prisma/client"
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common"
import { CurrentUser } from "../auth/decorators/current-user.decorator"
import { Roles } from "../auth/decorators/roles.decorator"
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard"
import { OptionalJwtAuthGuard } from "../auth/guards/optional-jwt-auth.guard"
import { RolesGuard } from "../auth/guards/roles.guard"
import { AuthUser } from "../auth/types/auth-user.type"
import { BloodRequestDonorService } from "./blood-request-donor.service"
import { BloodRequestService } from "./blood-request.service"
import { DonorMatchingService } from "./donor-matching.service"
import { CreateBloodRequestDto } from "./dto/create-blood-request.dto"
import { UpdateManualHospitalDto } from "./dto/update-manual-hospital.dto"
import { UpdateBloodRequestDto } from "./dto/update-blood-request.dto"

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
): number {
  if (!value) {
    return fallback
  }

  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback
  }

  return parsed
}

@Controller("blood-requests")
export class BloodRequestController {
  constructor(
    private readonly bloodRequestService: BloodRequestService,
    private readonly donorMatchingService: DonorMatchingService,
    private readonly donorService: BloodRequestDonorService,
  ) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  create(
    @CurrentUser() currentUser: AuthUser,
    @Body() dto: CreateBloodRequestDto,
  ) {
    return this.bloodRequestService.create(dto, currentUser)
  }

  @Get()
  @UseGuards(OptionalJwtAuthGuard)
  list(
    @CurrentUser() currentUser?: AuthUser,
    @Query("mine") mine = "false",
    @Query("status") status?: string,
    @Query("blood") blood?: string,
    @Query("urgency") urgency?: string,
    @Query("division") division?: string,
    @Query("district") district?: string,
    @Query("search") search?: string,
    @Query("page") page = "1",
    @Query("limit") limit = "20",
  ) {
    const mineFlag = mine === "true"
    const parsedStatuses = status
      ?.split(",")
      .map((item) => item.trim().toUpperCase())
      .filter((item) => item.length > 0)
    const hasInvalidStatus = Boolean(
      parsedStatuses?.some(
        (item) =>
          !(Object.values(BloodRequestStatus) as string[]).includes(item),
      ),
    )

    if (hasInvalidStatus) {
      throw new BadRequestException("Invalid status query value.")
    }

    if (blood && !(Object.values(BloodGroup) as string[]).includes(blood)) {
      throw new BadRequestException("Invalid blood query value.")
    }

    if (
      urgency &&
      !(Object.values(UrgencyLevel) as string[]).includes(urgency)
    ) {
      throw new BadRequestException("Invalid urgency query value.")
    }

    if (mineFlag && !currentUser) {
      throw new UnauthorizedException(
        "Authentication is required for mine=true.",
      )
    }

    return this.bloodRequestService.list(currentUser, {
      mine: mineFlag,
      statuses: parsedStatuses as BloodRequestStatus[] | undefined,
      blood: blood as BloodGroup | undefined,
      urgency: urgency as UrgencyLevel | undefined,
      division: division?.trim() || undefined,
      district: district?.trim() || undefined,
      search: search?.trim() || undefined,
      page: parsePositiveInteger(page, 1),
      limit: Math.min(parsePositiveInteger(limit, 20), 100),
    })
  }

  @Get("pending-manual-hospital")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  listPendingManualHospitalRequests(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
  ) {
    return this.bloodRequestService.listPendingManualHospitalRequests({
      page: parsePositiveInteger(page, 1),
      limit: Math.min(parsePositiveInteger(limit, 20), 100),
    })
  }

  @Get("my-participations")
  @UseGuards(JwtAuthGuard)
  listMyParticipations(
    @CurrentUser() user: AuthUser,
    @Query("page") page = "1",
    @Query("limit") limit = "20",
  ) {
    return this.donorService.listMyParticipations(
      user.sub,
      parsePositiveInteger(page, 1),
      Math.min(parsePositiveInteger(limit, 20), 100),
    )
  }

  @Patch(":id/approve-manual-hospital")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  approveManualHospitalRequest(
    @CurrentUser() currentUser: AuthUser,
    @Param("id") id: string,
  ) {
    return this.bloodRequestService.approveManualHospitalRequest(
      id,
      currentUser,
    )
  }

  @Patch(":id/manual-hospital")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  updateManualHospital(
    @CurrentUser() currentUser: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateManualHospitalDto,
  ) {
    return this.bloodRequestService.updateManualHospital(id, dto, currentUser)
  }

  @Get(":id/matching-donors")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  findMatchingDonors(
    @Param("id") id: string,
    @Query("radiusMeters") radiusMeters?: string,
    @Query("limit") limit?: string,
    @Query("includeCompatible") includeCompatible = "true",
  ) {
    const radius = radiusMeters
      ? parsePositiveInteger(radiusMeters, 20_000)
      : 20_000
    const maxResults = limit
      ? Math.min(parsePositiveInteger(limit, 50), 200)
      : 50

    return this.donorMatchingService.findMatchingDonors(id, {
      radiusMeters: radius,
      limit: maxResults,
      includeCompatible: includeCompatible !== "false",
    })
  }

  @Patch(":id/status")
  @UseGuards(JwtAuthGuard, RolesGuard)
  transitionStatus(
    @CurrentUser() currentUser: AuthUser,
    @Param("id") id: string,
    @Body() body: { status: string; reason?: string },
  ) {
    const validStatuses = Object.values(BloodRequestStatus) as string[];
    if (!validStatuses.includes(body.status)) {
      throw new BadRequestException(
        `Invalid status. Allowed: ${validStatuses.join(", ")}`,
      );
    }
    return this.bloodRequestService.transitionStatus(
      id,
      body.status as BloodRequestStatus,
      currentUser,
      body.reason,
    );
  }

  @Get(":id")
  @UseGuards(OptionalJwtAuthGuard)
  findById(@Param("id") id: string, @CurrentUser() currentUser?: AuthUser) {
    return this.bloodRequestService.findById(id, currentUser)
  }

  @Patch(":id")
  @UseGuards(JwtAuthGuard, RolesGuard)
  update(
    @CurrentUser() currentUser: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateBloodRequestDto,
  ) {
    return this.bloodRequestService.update(id, dto, currentUser)
  }

  @Delete(":id")
  @UseGuards(JwtAuthGuard, RolesGuard)
  remove(@CurrentUser() currentUser: AuthUser, @Param("id") id: string) {
    return this.bloodRequestService.remove(id, currentUser)
  }
}
