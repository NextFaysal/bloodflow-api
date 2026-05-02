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
import { CommentService } from './comment.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';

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

@ApiTags('Comments')
@Controller('comments')
@UseGuards(JwtAuthGuard)
export class CommentController {
  constructor(private readonly commentService: CommentService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateCommentDto,
  ) {
    return this.commentService.create(actor.sub, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('postId') postId?: string,
    @Query('parentId') parentId?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    if (!postId) {
      throw new BadRequestException('postId query is required.');
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.commentService.list(actor.sub, {
      postId,
      parentId,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCommentDto,
  ) {
    return this.commentService.update(id, actor.sub, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.commentService.remove(id, actor.sub);
  }
}
