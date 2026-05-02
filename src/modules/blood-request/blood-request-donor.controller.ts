import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { BloodRequestDonorService } from './blood-request-donor.service';
import { RespondToRequestDto, UpdateDonorStatusDto } from './dto/donor-response.dto';

@ApiTags('Blood Request Donors')
@Controller('blood-requests/:requestId/donors')
@UseGuards(JwtAuthGuard)
export class BloodRequestDonorController {
  constructor(private readonly donorService: BloodRequestDonorService) {}

  @Post()
  respond(
    @Param('requestId') requestId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: RespondToRequestDto,
  ) {
    return this.donorService.respondToRequest(requestId, user.sub, dto.eta);
  }

  @Get()
  listDonors(@Param('requestId') requestId: string) {
    return this.donorService.listDonors(requestId);
  }

  @Patch(':donorId/status')
  updateStatus(
    @Param('requestId') requestId: string,
    @Param('donorId') donorId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateDonorStatusDto,
  ) {
    return this.donorService.updateDonorStatus(
      requestId,
      donorId,
      dto.status,
      user,
      {
        donationPostContent: dto.donationPostContent,
        donationMediaUrls: dto.donationMediaUrls,
      },
    );
  }

  @Patch(':donorId/approve')
  approveDonorConnection(
    @Param('requestId') requestId: string,
    @Param('donorId') donorId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.donorService.approveDonorConnection(requestId, donorId, user);
  }

  @Patch(':donorId/confirm-arrival')
  confirmArrival(
    @Param('requestId') requestId: string,
    @Param('donorId') donorId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.donorService.confirmDonorArrival(requestId, donorId, user);
  }

  @Delete('me')
  cancelMyParticipation(
    @Param('requestId') requestId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.donorService.cancelParticipation(requestId, user.sub);
  }
}
