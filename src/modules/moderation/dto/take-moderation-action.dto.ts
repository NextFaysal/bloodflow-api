import { ModerationActionType, ModerationTargetType } from '@prisma/client';
import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class TakeModerationActionDto {
  @IsEnum(ModerationTargetType)
  targetType!: ModerationTargetType;

  @IsString()
  targetId!: string;

  @IsEnum(ModerationActionType)
  actionType!: ModerationActionType;

  @IsOptional()
  @IsString()
  flagId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
