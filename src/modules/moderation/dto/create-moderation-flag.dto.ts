import { ModerationTargetType } from '@prisma/client';
import {
  IsNumber,
  IsOptional,
  IsString,
  IsEnum,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateModerationFlagDto {
  @IsEnum(ModerationTargetType)
  targetType!: ModerationTargetType;

  @IsString()
  targetId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  confidence?: number;
}
