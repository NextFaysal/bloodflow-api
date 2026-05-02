import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateEligibilityCheckDto } from './dto/create-eligibility-check.dto';
import { EligibilityService } from './eligibility.service';

@ApiTags('Eligibility')
@Controller('eligibility')
@UseGuards(JwtAuthGuard)
export class EligibilityController {
  constructor(private readonly eligibilityService: EligibilityService) {}

  @Post('check')
  check(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateEligibilityCheckDto,
  ) {
    return this.eligibilityService.checkEligibility(user.sub, dto);
  }

  @Get('latest')
  getLatest(@CurrentUser() user: AuthUser) {
    return this.eligibilityService.getLatest(user.sub);
  }

  @Get('history')
  getHistory(@CurrentUser() user: AuthUser) {
    return this.eligibilityService.getHistory(user.sub);
  }
}
