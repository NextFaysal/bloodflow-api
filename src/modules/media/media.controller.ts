import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { existsSync, mkdirSync } from 'fs';
import { randomUUID } from 'crypto';
import type { Request } from 'express';
import { AuthUser } from '../auth/types/auth-user.type';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { MediaService } from './media.service';

const MAX_UPLOAD_SIZE_BYTES = 25 * 1024 * 1024;

const ALLOWED_MIME_PREFIXES = ['image/', 'video/', 'audio/', 'text/'];
const ALLOWED_MIME_SET = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/x-tar',
]);

function resolveUploadDirectory() {
  const uploadDir = join(process.cwd(), 'uploads');
  if (!existsSync(uploadDir)) {
    mkdirSync(uploadDir, { recursive: true });
  }
  return uploadDir;
}

function isAllowedMimeType(mimeType: string): boolean {
  if (ALLOWED_MIME_SET.has(mimeType)) {
    return true;
  }
  return ALLOWED_MIME_PREFIXES.some((prefix) => mimeType.startsWith(prefix));
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function parseSortBy(value: string | undefined) {
  const normalized = value?.trim();
  const allowed = new Set(['createdAt', 'size', 'name', 'type', 'usage']);
  if (!normalized || !allowed.has(normalized)) {
    return 'createdAt' as const;
  }
  return normalized as 'createdAt' | 'size' | 'name' | 'type' | 'usage';
}

function parseSortOrder(value: string | undefined) {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'asc' || normalized === 'desc') {
    return normalized as 'asc' | 'desc';
  }
  return 'desc' as const;
}

@ApiTags('Media')
@ApiBearerAuth('access-token')
@Controller('media')
@UseGuards(JwtAuthGuard)
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, callback) => {
          callback(null, resolveUploadDirectory());
        },
        filename: (_req, file, callback) => {
          const extension = extname(file.originalname || '').toLowerCase();
          const safeExtension =
            extension && extension.length <= 10 ? extension : '';
          callback(null, `${Date.now()}-${randomUUID()}${safeExtension}`);
        },
      }),
      limits: {
        fileSize: MAX_UPLOAD_SIZE_BYTES,
      },
      fileFilter: (_req, file, callback) => {
        if (!isAllowedMimeType(file.mimetype)) {
          return callback(
            new BadRequestException(
              'File type is not supported for media library upload.',
            ),
            false,
          );
        }
        return callback(null, true);
      },
    }),
  )
  async upload(
    @CurrentUser() actor: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: Request,
  ) {
    if (!file) {
      throw new BadRequestException('File is required.');
    }

    const protocol =
      (req.headers['x-forwarded-proto'] as string | undefined) ||
      req.protocol ||
      'http';
    const host = req.get('host');
    const path = `/uploads/${file.filename}`;
    const url = host ? `${protocol}://${host}${path}` : path;

    return this.mediaService.createFromUpload({
      uploaderId: actor.sub,
      originalName: file.originalname,
      storageName: file.filename,
      mimeType: file.mimetype,
      extension: extname(file.originalname || '') || null,
      size: file.size,
      path,
      url,
      isPublic: true,
    });
  }

  @Get('library')
  list(
    @CurrentUser() actor: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '24',
    @Query('category') category?: string,
    @Query('q') q?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string,
  ) {
    const safePage = parsePositiveInt(page, 1);
    const safeLimit = Math.min(parsePositiveInt(limit, 24), 100);

    return this.mediaService.listLibrary({
      actorId: actor.sub,
      page: safePage,
      limit: safeLimit,
      category: category?.trim() || undefined,
      q: q?.trim() || undefined,
      sortBy: parseSortBy(sortBy),
      sortOrder: parseSortOrder(sortOrder),
    });
  }

  @Delete(':id')
  delete(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.mediaService.removeAsset(id, actor.sub);
  }
}
