import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/types/auth-user.type';
import { ReactPostDto } from './dto/react-post.dto';
import { ShareContentDto } from './dto/share-content.dto';
import { SocialCommentDto } from './dto/social-comment.dto';
import { SocialInteractionService } from './social.interaction.service';

@ApiTags('Social')
@Controller('social')
@UseGuards(JwtAuthGuard)
export class SocialController {
  constructor(private readonly socialInteractionService: SocialInteractionService) {}

  @Post('react')
  react(
    @CurrentUser() actor: AuthUser,
    @Body() dto: ReactPostDto,
  ) {
    return this.socialInteractionService.react(actor.sub, dto);
  }

  @Post('comment')
  comment(
    @CurrentUser() actor: AuthUser,
    @Body() dto: SocialCommentDto,
  ) {
    return this.socialInteractionService.comment(actor.sub, dto);
  }

  @Post('share')
  share(
    @CurrentUser() actor: AuthUser,
    @Body() dto: ShareContentDto,
  ) {
    return this.socialInteractionService.share(actor.sub, dto);
  }
}
