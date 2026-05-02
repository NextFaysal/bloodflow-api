import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { ScanQrDto } from './dto/scan-qr.dto';
import { QrService } from './qr.service';

type QrScanViewAs = 'donor' | 'scanner';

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

@ApiTags('QR')
@Controller('qr')
@UseGuards(JwtAuthGuard)
export class QrController {
  constructor(private readonly qrService: QrService) {}

  @Get('me')
  getMyCard(@CurrentUser() actor: AuthUser) {
    return this.qrService.getMyCard(actor);
  }

  @Get('donor/:qrCode')
  findDonorByQrCode(
    @CurrentUser() actor: AuthUser,
    @Param('qrCode') qrCode: string,
  ) {
    return this.qrService.findDonorByQrCode(qrCode, actor);
  }

  @Post('scan')
  scan(
    @CurrentUser() actor: AuthUser,
    @Body() dto: ScanQrDto,
  ) {
    return this.qrService.scan(actor, dto);
  }

  @Get('scans')
  listScans(
    @CurrentUser() actor: AuthUser,
    @Query('mine') mine = 'true',
    @Query('as') as = 'donor',
    @Query('donorId') donorId?: string,
    @Query('scannedById') scannedById?: string,
    @Query('requestId') requestId?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (!['donor', 'scanner'].includes(as)) {
      throw new BadRequestException("as must be either 'donor' or 'scanner'.");
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.qrService.listScans(actor, {
      mine: mine === 'true',
      as: as as QrScanViewAs,
      donorId,
      scannedById,
      requestId,
      page: safePage,
      limit: safeLimit,
    });
  }
}
