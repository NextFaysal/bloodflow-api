import { SocialKitStatus } from '@prisma/client';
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
import { CreateSocialKitDto } from './dto/create-social-kit.dto';
import { UpdateSocialKitDto } from './dto/update-social-kit.dto';
import { SocialKitService } from './social-kit.service';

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

@ApiTags('Social Kits')
@Controller('social-kits')
@UseGuards(JwtAuthGuard)
export class SocialKitController {
  constructor(private readonly socialKitService: SocialKitService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateSocialKitDto,
  ) {
    return this.socialKitService.create(actor, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('mine') mine = 'true',
    @Query('requestId') requestId?: string,
    @Query('status') status?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedStatus: SocialKitStatus | undefined;

    if (status) {
      if (!(Object.values(SocialKitStatus) as string[]).includes(status)) {
        throw new BadRequestException('Invalid social kit status filter.');
      }

      parsedStatus = status as SocialKitStatus;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.socialKitService.list(actor, {
      mine: mine === 'true',
      requestId,
      status: parsedStatus,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.socialKitService.getById(id, actor);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateSocialKitDto,
  ) {
    return this.socialKitService.update(id, actor, dto);
  }

  @Patch(':id/share')
  markShared(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.socialKitService.markShared(id, actor);
  }

  @Delete(':id')
  remove(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.socialKitService.remove(id, actor);
  }
}
