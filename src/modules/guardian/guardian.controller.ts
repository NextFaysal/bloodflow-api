import { Controller, Delete, Get, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { GuardianService } from './guardian.service';

@ApiTags('Guardian Watchlist')
@Controller('guardian')
@UseGuards(JwtAuthGuard)
export class GuardianController {
  constructor(private readonly guardianService: GuardianService) {}

  @Post('join')
  join(@CurrentUser() user: AuthUser) {
    return this.guardianService.joinWatchlist(user.sub);
  }

  @Delete('leave')
  leave(@CurrentUser() user: AuthUser) {
    return this.guardianService.leaveWatchlist(user.sub);
  }

  @Get('status')
  status(@CurrentUser() user: AuthUser) {
    return this.guardianService.getMyStatus(user.sub);
  }
}
