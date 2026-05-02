import { PostVisibility } from '@prisma/client';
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
import { CreatePostDto } from './dto/create-post.dto';
import { UpdatePostDto } from './dto/update-post.dto';
import { PostService } from './post.service';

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

@ApiTags('Posts')
@Controller('posts')
@UseGuards(JwtAuthGuard)
export class PostController {
  constructor(private readonly postService: PostService) {}

  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreatePostDto,
  ) {
    return this.postService.create(actor.sub, dto);
  }

  @Get()
  list(
    @CurrentUser() actor: AuthUser,
    @Query('mine') mine = 'false',
    @Query('groupId') groupId?: string,
    @Query('authorId') authorId?: string,
    @Query('visibility') visibility?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    let parsedVisibility: PostVisibility | undefined;
    if (visibility) {
      if (!(Object.values(PostVisibility) as string[]).includes(visibility)) {
        throw new BadRequestException(
          "visibility must be one of: 'PUBLIC', 'FRIENDS', 'GROUP'.",
        );
      }
      parsedVisibility = visibility as PostVisibility;
    }

    const safePage = parsePositiveInteger(page, 1);
    const safeLimit = Math.min(parsePositiveInteger(limit, 20), 100);

    return this.postService.list(actor.sub, {
      mine: mine === 'true',
      groupId,
      authorId,
      visibility: parsedVisibility,
      page: safePage,
      limit: safeLimit,
    });
  }

  @Get(':id')
  getById(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.postService.getById(id, actor.sub);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePostDto,
  ) {
    return this.postService.update(id, actor.sub, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
  ) {
    return this.postService.remove(id, actor.sub);
  }
}
