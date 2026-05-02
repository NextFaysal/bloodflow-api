import { TeamType } from '@prisma/client';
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
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateTeamDto } from './dto/create-team.dto';
import { UpdateTeamDto } from './dto/update-team.dto';
import { TeamService } from './team.service';

type TeamLeaderboardScope = 'national' | 'division' | 'district';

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

@ApiTags('Teams')
@Controller('teams')
@UseGuards(JwtAuthGuard)
export class TeamController {
  constructor(private readonly teamService: TeamService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateTeamDto,
  ) {
    return this.teamService.create(actor, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('mine') mine = 'false',
    @Query('type') type?: string,
    @Query('division') division?: string,
    @Query('district') district?: string,
    @Query('thana') thana?: string,
    @Query('q') q?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedType: TeamType | undefined;
    if (type) {
      if (!(Object.values(TeamType) as string[]).includes(type)) {
        throw new BadRequestException(
          "type must be one of: 'FAMILY', 'CORPORATE', 'CLUB'.",
        );
      }
      parsedType = type as TeamType;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.teamService.list(actor, {
      mine: mine === 'true',
      type: parsedType,
      division: division?.trim(),
      district: district?.trim(),
      thana: thana?.trim(),
      q,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get('leaderboard')
  leaderboard(
    @Query('scope') scope = 'national',
    @Query('location') location?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (!['national', 'division', 'district'].includes(scope)) {
      throw new BadRequestException(
        "scope must be one of: 'national', 'division', 'district'.",
      );
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.teamService.getLeaderboard(
      scope as TeamLeaderboardScope,
      location,
      safePage,
      safeLimit,
    );
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.teamService.getById(id, actor);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTeamDto,
  ) {
    return this.teamService.update(id, actor, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.teamService.remove(id, actor);
  }

  @Post(':id/join')
  join(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.teamService.join(id, actor);
  }

  @Post(':id/leave')
  leave(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.teamService.leave(id, actor);
  }

  @Delete(':id/members/:memberId')
  removeMember(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ) {
    return this.teamService.removeMember(id, memberId, actor);
  }
}

