import { ShareContentType, SharePlatform } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class ShareContentDto {
  @IsString()
  contentId!: string;

  @IsEnum(ShareContentType)
  contentType!: ShareContentType;

  @IsEnum(SharePlatform)
  platform!: SharePlatform;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  message?: string;
}
