import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { AttributeShareDonationDto } from './dto/attribute-share-donation.dto';
import { ShareAttributionService } from './share.attribution.service';

@ApiTags('Share')
@Controller('share')
@UseGuards(JwtAuthGuard)
export class ShareController {
  constructor(private readonly shareAttributionService: ShareAttributionService) {}

  @Post('attribute-donation')
  attributeDonation(
    @CurrentUser() _actor: AuthUser,
    @Body() dto: AttributeShareDonationDto,
  ) {
    return this.shareAttributionService.attributeDonation(
      dto.requestId,
      dto.donorId,
      dto.sharerId,
    );
  }
}
