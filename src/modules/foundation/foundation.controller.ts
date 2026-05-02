import {
  BloodGroup,
  FoundationMemberInviteStatus,
  FoundationJoinRequestStatus,
} from '@prisma/client';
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
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateFoundationCampaignDto } from './dto/create-foundation-campaign.dto';
import { CreateFoundationJoinRequestDto } from './dto/create-foundation-join-request.dto';
import { CreateFoundationMemberInviteDto } from './dto/create-foundation-member-invite.dto';
import { CreateFoundationDto } from './dto/create-foundation.dto';
import { RespondFoundationMemberInviteDto } from './dto/respond-foundation-member-invite.dto';
import { ReviewFoundationJoinRequestDto } from './dto/review-foundation-join-request.dto';
import { UpdateFoundationDto } from './dto/update-foundation.dto';
import { UpdateFoundationCampaignDto } from './dto/update-foundation-campaign.dto';
import { UpdateFoundationMemberRoleDto } from './dto/update-foundation-member-role.dto';
import { FoundationService } from './foundation.service';

const CAMPAIGN_STATUSES = ['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED'] as const;
const LAST_DONATION_FILTERS = [
  'ALL',
  'NEVER',
  'WITHIN_3M',
  'WITHIN_6M',
  'WITHIN_12M',
  'OVER_12M',
] as const;
const DONATION_ELIGIBILITY_FILTERS = ['ALL', 'ELIGIBLE_NOW', 'COOLDOWN'] as const;

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

@Controller('foundations')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FoundationController {
  constructor(private readonly foundationService: FoundationService) {}

  @Post()
  create(
    @CurrentUser() currentUser: AuthUser,
    @Body() dto: CreateFoundationDto,
  ) {
    return this.foundationService.create(dto, currentUser.sub);
  }

  @Get()
  list(
    @CurrentUser() currentUser: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('ownedOnly') ownedOnly = 'false',
    @Query('q') q?: string,
    @Query('division') division?: string,
    @Query('district') district?: string,
    @Query('thana') thana?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
  ) {
    const ownedOnlyFlag = ownedOnly === 'true';
    return this.foundationService.list(
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
      currentUser,
      ownedOnlyFlag,
      {
        q,
        division,
        district,
        thana,
        fromDate,
        toDate,
      },
    );
  }

  @Get('me/join-requests')
  myJoinRequests(
    @CurrentUser() currentUser: AuthUser,
    @Query('status') status?: string,
  ) {
    if (
      status &&
      !(Object.values(FoundationJoinRequestStatus) as string[]).includes(status)
    ) {
      throw new BadRequestException('Invalid join-request status.');
    }

    return this.foundationService.listMyJoinRequests(
      currentUser.sub,
      status as FoundationJoinRequestStatus | undefined,
    );
  }

  @Get('me/member-invites')
  myMemberInvites(
    @CurrentUser() currentUser: AuthUser,
    @Query('status') status?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (
      status &&
      !(Object.values(FoundationMemberInviteStatus) as string[]).includes(status)
    ) {
      throw new BadRequestException('Invalid member-invite status.');
    }

    return this.foundationService.listMyMemberInvites(
      currentUser.sub,
      status as FoundationMemberInviteStatus | undefined,
      parsePositiveInteger(page, 1),
      Math.min(parsePositiveInteger(limit, 20), 100),
    );
  }

  @Get(':id')
  findById(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
  ) {
    return this.foundationService.findById(id, currentUser);
  }

  @Get(':id/dashboard')
  dashboard(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
  ) {
    return this.foundationService.getOrganizationDashboard(id, currentUser);
  }

  @Get(':id/donors')
  listDonors(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Query('q') q?: string,
    @Query('blood') blood?: string,
    @Query('availability') availability?: 'ALL' | 'AVAILABLE' | 'UNAVAILABLE',
    @Query('division') division?: string,
    @Query('district') district?: string,
    @Query('thana') thana?: string,
    @Query('lastDonation')
    lastDonation?:
      | 'ALL'
      | 'NEVER'
      | 'WITHIN_3M'
      | 'WITHIN_6M'
      | 'WITHIN_12M'
      | 'OVER_12M',
    @Query('donationEligibility')
    donationEligibility?: 'ALL' | 'ELIGIBLE_NOW' | 'COOLDOWN',
    @Query('lastDonationFrom') lastDonationFrom?: string,
    @Query('lastDonationTo') lastDonationTo?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (blood && !(Object.values(BloodGroup) as string[]).includes(blood)) {
      throw new BadRequestException('Invalid blood group.');
    }
    if (
      lastDonation &&
      !(LAST_DONATION_FILTERS as readonly string[]).includes(lastDonation)
    ) {
      throw new BadRequestException('Invalid last-donation filter.');
    }
    if (
      donationEligibility &&
      !(DONATION_ELIGIBILITY_FILTERS as readonly string[]).includes(
        donationEligibility,
      )
    ) {
      throw new BadRequestException('Invalid donation-eligibility filter.');
    }

    return this.foundationService.listOrganizationDonors(
      id,
      currentUser,
      q,
      blood as BloodGroup | undefined,
      availability,
      division,
      district,
      thana,
      lastDonation,
      donationEligibility,
      lastDonationFrom,
      lastDonationTo,
      parsePositiveInteger(page, 1),
      Math.min(parsePositiveInteger(limit, 20), 100),
    );
  }

  @Get(':id/invite-candidates')
  listInviteCandidates(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Query('q') q?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.foundationService.listInviteCandidates(
      id,
      currentUser,
      q,
      parsePositiveInteger(page, 1),
      Math.min(parsePositiveInteger(limit, 20), 100),
    );
  }

  @Post(':id/campaigns')
  createCampaign(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateFoundationCampaignDto,
  ) {
    return this.foundationService.createCampaign(id, currentUser, dto);
  }

  @Get(':id/campaigns')
  listCampaigns(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Query('status') status?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (status && !(CAMPAIGN_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException('Invalid campaign status.');
    }

    return this.foundationService.listCampaigns(
      id,
      currentUser,
      status as (typeof CAMPAIGN_STATUSES)[number] | undefined,
      parsePositiveInteger(page, 1),
      Math.min(parsePositiveInteger(limit, 20), 100),
    );
  }

  @Patch('campaigns/:campaignId')
  updateCampaign(
    @CurrentUser() currentUser: AuthUser,
    @Param('campaignId') campaignId: string,
    @Body() dto: UpdateFoundationCampaignDto,
  ) {
    return this.foundationService.updateCampaign(campaignId, currentUser, dto);
  }

  @Post(':id/join-requests')
  requestJoin(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateFoundationJoinRequestDto,
  ) {
    return this.foundationService.requestJoin(id, currentUser, dto.note);
  }

  @Post(':id/member-invites')
  createMemberInvite(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateFoundationMemberInviteDto,
  ) {
    return this.foundationService.createMemberInvite(
      id,
      currentUser,
      dto.userId,
      dto.userSlug,
      dto.note,
    );
  }

  @Get(':id/member-invites')
  listMemberInvites(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Query('status') status?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (
      status &&
      !(Object.values(FoundationMemberInviteStatus) as string[]).includes(status)
    ) {
      throw new BadRequestException('Invalid member-invite status.');
    }

    return this.foundationService.listMemberInvites(
      id,
      currentUser,
      status as FoundationMemberInviteStatus | undefined,
      parsePositiveInteger(page, 1),
      Math.min(parsePositiveInteger(limit, 20), 100),
    );
  }

  @Patch('member-invites/:inviteId/respond')
  respondMemberInvite(
    @CurrentUser() currentUser: AuthUser,
    @Param('inviteId') inviteId: string,
    @Body() dto: RespondFoundationMemberInviteDto,
  ) {
    if (
      dto.status !== FoundationMemberInviteStatus.ACCEPTED &&
      dto.status !== FoundationMemberInviteStatus.REJECTED
    ) {
      throw new BadRequestException(
        'Member invite can be responded only as ACCEPTED or REJECTED.',
      );
    }

    return this.foundationService.respondMemberInvite(
      inviteId,
      currentUser,
      dto.status,
      dto.note,
    );
  }

  @Patch(':id/member-invites/:inviteId/cancel')
  cancelMemberInvite(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Param('inviteId') inviteId: string,
  ) {
    return this.foundationService.cancelMemberInvite(id, inviteId, currentUser);
  }

  @Get(':id/join-requests')
  listJoinRequests(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Query('status') status?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (
      status &&
      !(Object.values(FoundationJoinRequestStatus) as string[]).includes(status)
    ) {
      throw new BadRequestException('Invalid join-request status.');
    }

    return this.foundationService.listJoinRequests(
      id,
      currentUser,
      status as FoundationJoinRequestStatus | undefined,
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
    );
  }

  @Patch('join-requests/:requestId/review')
  reviewJoinRequest(
    @CurrentUser() currentUser: AuthUser,
    @Param('requestId') requestId: string,
    @Body() dto: ReviewFoundationJoinRequestDto,
  ) {
    return this.foundationService.reviewJoinRequest(requestId, currentUser, dto);
  }

  @Patch('join-requests/:requestId/cancel')
  cancelMyJoinRequest(
    @CurrentUser() currentUser: AuthUser,
    @Param('requestId') requestId: string,
  ) {
    return this.foundationService.cancelMyJoinRequest(requestId, currentUser);
  }

  @Get(':id/members')
  listMembers(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
  ) {
    return this.foundationService.listMembers(id, currentUser);
  }

  @Patch(':id/members/:memberId/role')
  updateMemberRole(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateFoundationMemberRoleDto,
  ) {
    return this.foundationService.updateMemberRole(id, memberId, dto.role, currentUser);
  }

  @Delete(':id/members/:memberId')
  removeMember(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ) {
    return this.foundationService.removeMember(id, memberId, currentUser);
  }

  @Patch(':id')
  update(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateFoundationDto,
  ) {
    return this.foundationService.update(id, dto, currentUser);
  }

  @Delete(':id')
  remove(
    @CurrentUser() currentUser: AuthUser,
    @Param('id') id: string,
  ) {
    return this.foundationService.remove(id, currentUser);
  }
}

