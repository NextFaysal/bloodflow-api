import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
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
import { FcmService } from './fcm.service';
import { NotificationService } from './notification.service';
import { SavePushSubscriptionDto } from './dto/push-subscription.dto';

@ApiTags('Notifications')
@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly fcmService: FcmService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('unreadOnly') unreadOnly = 'false',
  ) {
    return this.notificationService.listForUser(
      user.sub,
      Number.parseInt(page, 10),
      Number.parseInt(limit, 10),
      unreadOnly === 'true',
    );
  }

  @Get('push/public-key')
  getPushPublicKey() {
    return this.notificationService.getPushPublicKey();
  }

  @Post('push/subscribe')
  savePushSubscription(
    @CurrentUser() user: AuthUser,
    @Body() dto: SavePushSubscriptionDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.notificationService.savePushSubscription(user.sub, {
      ...dto,
      userAgent: dto.userAgent ?? userAgent,
    });
  }

  @Delete('push/subscribe')
  removePushSubscription(
    @CurrentUser() user: AuthUser,
    @Body() dto: { endpoint?: string },
  ) {
    return this.notificationService.removePushSubscription(
      user.sub,
      dto.endpoint,
    );
  }

  // ── FCM (Firebase Cloud Messaging) endpoints ──────────────────────

  @Post('fcm/register')
  registerFcmToken(
    @CurrentUser() user: AuthUser,
    @Body() dto: { token: string; deviceId?: string; platform?: string },
  ) {
    return this.fcmService.registerToken(
      user.sub,
      dto.token,
      dto.deviceId,
      dto.platform,
    );
  }

  @Delete('fcm/register')
  removeFcmToken(
    @CurrentUser() user: AuthUser,
    @Body() dto: { token?: string },
  ) {
    return this.fcmService.removeToken(user.sub, dto.token);
  }

  // ── Notification CRUD ─────────────────────────────────────────────

  @Patch('read-all')
  markAllAsRead(@CurrentUser() user: AuthUser) {
    return this.notificationService.markAllAsRead(user.sub);
  }

  @Patch(':id/read')
  markAsRead(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    return this.notificationService.markAsRead(id, user.sub);
  }

  @Delete(':id')
  delete(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    return this.notificationService.deleteNotification(id, user.sub);
  }
}
