import { BranchVerificationStatus, UserRole } from "@prisma/client"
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
  UseGuards,
} from "@nestjs/common"
import { Roles } from "../auth/decorators/roles.decorator"
import { CurrentUser } from "../auth/decorators/current-user.decorator"
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard"
import { RolesGuard } from "../auth/guards/roles.guard"
import { AuthUser } from "../auth/types/auth-user.type"
import { BranchService } from "./branch.service"
import { CreateBranchDto } from "./dto/create-branch.dto"
import { ReviewBranchVerificationDto } from "./dto/review-branch-verification.dto"
import { UpdateBranchDto } from "./dto/update-branch.dto"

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

function parseDateValue(value: string | undefined): Date | undefined {
  if (!value) {
    return undefined
  }

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException("Invalid date filter value.")
  }

  return parsed
}

@Controller("branches")
@UseGuards(JwtAuthGuard, RolesGuard)
export class BranchController {
  constructor(private readonly branchService: BranchService) {}

  @Post()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
  )
  create(@CurrentUser() currentUser: AuthUser, @Body() dto: CreateBranchDto) {
    return this.branchService.create(dto, currentUser)
  }

  @Get()
  list(
    @CurrentUser() currentUser: AuthUser,
    @Query("foundationId") foundationId?: string,
    @Query("ownedOnly") ownedOnly = "false",
    @Query("verificationStatus") verificationStatus?: string,
  ) {
    const ownedOnlyFlag = ownedOnly === "true"
    if (
      verificationStatus &&
      !(Object.values(BranchVerificationStatus) as string[]).includes(
        verificationStatus,
      )
    ) {
      throw new BadRequestException("Invalid verification status.")
    }

    return this.branchService.list(
      foundationId,
      currentUser,
      ownedOnlyFlag,
      verificationStatus as BranchVerificationStatus | undefined,
    )
  }

  @Get(":id")
  findById(@CurrentUser() currentUser: AuthUser, @Param("id") id: string) {
    return this.branchService.findById(id, currentUser)
  }

  @Get(":id/verification-history")
  verificationHistory(
    @CurrentUser() currentUser: AuthUser,
    @Param("id") id: string,
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("status") status?: string,
    @Query("fromDate") fromDate?: string,
    @Query("toDate") toDate?: string,
    @Query("reviewerQ") reviewerQ?: string,
  ) {
    const safePage = parsePositiveInteger(page, 1)
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100)
    if (
      status &&
      !(Object.values(BranchVerificationStatus) as string[]).includes(status)
    ) {
      throw new BadRequestException("Invalid verification status filter.")
    }

    return this.branchService.listVerificationHistory(
      id,
      currentUser,
      safePage,
      safeLimit,
      status as BranchVerificationStatus | undefined,
      parseDateValue(fromDate),
      parseDateValue(toDate),
      reviewerQ,
    )
  }

  @Get(":id/dashboard")
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
    UserRole.BRANCH_MANAGER,
    UserRole.BRANCH_STAFF,
  )
  dashboard(@CurrentUser() currentUser: AuthUser, @Param("id") id: string) {
    return this.branchService.getDashboard(id, currentUser)
  }

  @Patch(":id")
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
  )
  update(
    @CurrentUser() currentUser: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.branchService.update(id, dto, currentUser)
  }

  @Patch(":id/verification")
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  reviewVerification(
    @CurrentUser() currentUser: AuthUser,
    @Param("id") id: string,
    @Body() dto: ReviewBranchVerificationDto,
  ) {
    return this.branchService.reviewVerification(id, dto, currentUser)
  }

  @Delete(":id")
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN_SYSTEM,
    UserRole.ADMIN_BF,
    UserRole.FOUNDATION_OWNER,
  )
  remove(@CurrentUser() currentUser: AuthUser, @Param("id") id: string) {
    return this.branchService.remove(id, currentUser)
  }
}
