import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { unlink } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';

type MediaCategory = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' | 'ARCHIVE' | 'OTHER';
type MediaSortBy = 'createdAt' | 'size' | 'name' | 'type' | 'usage';
type MediaSortOrder = 'asc' | 'desc';

@Injectable()
export class MediaService {
  constructor(private readonly prisma: PrismaService) {}

  async createFromUpload(data: {
    uploaderId: string;
    originalName: string;
    storageName: string;
    mimeType: string;
    extension?: string | null;
    size: number;
    path: string;
    url: string;
    isPublic?: boolean;
  }) {
    const category = this.detectCategory(data.mimeType);
    return this.prisma.mediaAsset.create({
      data: {
        uploaderId: data.uploaderId,
        originalName: data.originalName,
        storageName: data.storageName,
        mimeType: data.mimeType,
        extension: data.extension ?? null,
        size: data.size,
        category,
        path: data.path,
        url: data.url,
        isPublic: data.isPublic ?? true,
      },
    });
  }

  async listLibrary(params: {
    actorId: string;
    page: number;
    limit: number;
    category?: string;
    q?: string;
    sortBy?: MediaSortBy;
    sortOrder?: MediaSortOrder;
  }) {
    const skip = (params.page - 1) * params.limit;
    const where: Prisma.MediaAssetWhereInput = {
      uploaderId: params.actorId,
      ...(params.category ? { category: params.category.toUpperCase() } : {}),
      ...(params.q
        ? {
            OR: [
              { originalName: { contains: params.q, mode: 'insensitive' as const } },
              { mimeType: { contains: params.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const sortBy = params.sortBy ?? 'createdAt';
    const sortOrder: Prisma.SortOrder = params.sortOrder ?? 'desc';

    const includeUploader = {
      uploader: {
        select: {
          id: true,
          slug: true,
          profile: {
            select: {
              name: true,
            },
          },
        },
      },
    } satisfies Prisma.MediaAssetInclude;

    const total = await this.prisma.mediaAsset.count({ where });

    if (sortBy === 'usage') {
      const allRows = await this.prisma.mediaAsset.findMany({
        where,
        include: includeUploader,
      });

      const rowsWithUsage = await Promise.all(
        allRows.map(async (asset) => {
          const usage = await this.computeUsage(asset.url);
          return {
            ...asset,
            usage,
          };
        }),
      );

      rowsWithUsage.sort((a, b) => {
        const diff = a.usage.total - b.usage.total;
        return sortOrder === 'asc' ? diff : -diff;
      });

      const paged = rowsWithUsage.slice(skip, skip + params.limit);
      return {
        data: paged,
        meta: {
          total,
          page: params.page,
          limit: params.limit,
          totalPages: Math.ceil(total / params.limit),
        },
      };
    }

    const orderBy: Prisma.MediaAssetOrderByWithRelationInput =
      sortBy === 'size'
        ? { size: sortOrder }
        : sortBy === 'name'
          ? { originalName: sortOrder }
          : sortBy === 'type'
            ? { mimeType: sortOrder }
            : { createdAt: sortOrder };

    const data = await this.prisma.mediaAsset.findMany({
      where,
      skip,
      take: params.limit,
      orderBy,
      include: includeUploader,
    });

    const dataWithUsage = await Promise.all(
      data.map(async (asset) => {
        const usage = await this.computeUsage(asset.url);
        return {
          ...asset,
          usage,
        };
      }),
    );

    return {
      data: dataWithUsage,
      meta: {
        total,
        page: params.page,
        limit: params.limit,
        totalPages: Math.ceil(total / params.limit),
      },
    };
  }

  private async computeUsage(url: string) {
    const [profileUsage, postUsage, messageUsage] = await Promise.all([
      this.prisma.userProfile.count({
        where: {
          OR: [{ profileImage: url }, { coverImage: url }],
        },
      }),
      this.prisma.post.count({
        where: {
          mediaUrls: {
            has: url,
          },
        },
      }),
      this.prisma.message.count({
        where: {
          attachments: {
            path: ['url'],
            equals: url,
          },
        },
      }),
    ]);

    return {
      profile: profileUsage,
      post: postUsage,
      message: messageUsage,
      total: profileUsage + postUsage + messageUsage,
    };
  }

  async removeAsset(id: string, actorId: string) {
    const existing = await this.prisma.mediaAsset.findUnique({
      where: { id },
      select: {
        id: true,
        uploaderId: true,
        storageName: true,
        path: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Media asset not found.');
    }

    if (existing.uploaderId !== actorId) {
      throw new ForbiddenException('You can only delete your own uploads.');
    }

    await this.prisma.mediaAsset.delete({
      where: { id: existing.id },
    });

    const diskPath = join(process.cwd(), 'uploads', existing.storageName);
    if (existsSync(diskPath)) {
      await unlink(diskPath).catch(() => null);
    }

    return {
      id: existing.id,
      deleted: true,
    };
  }

  private detectCategory(mimeType: string): MediaCategory {
    if (!mimeType) {
      return 'OTHER';
    }

    if (mimeType.startsWith('image/')) {
      return 'IMAGE';
    }
    if (mimeType.startsWith('video/')) {
      return 'VIDEO';
    }
    if (mimeType.startsWith('audio/')) {
      return 'AUDIO';
    }
    if (
      mimeType.includes('pdf') ||
      mimeType.includes('msword') ||
      mimeType.includes('officedocument') ||
      mimeType.startsWith('text/')
    ) {
      return 'DOCUMENT';
    }
    if (
      mimeType.includes('zip') ||
      mimeType.includes('rar') ||
      mimeType.includes('7z') ||
      mimeType.includes('tar')
    ) {
      return 'ARCHIVE';
    }

    return 'OTHER';
  }
}
