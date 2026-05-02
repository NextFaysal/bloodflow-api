import { ModerationTargetType } from '@prisma/client';
import { IsEnum, IsString } from 'class-validator';

export class ScanContentDto {
  @IsEnum(ModerationTargetType)
  targetType!: ModerationTargetType;

  @IsString()
  targetId!: string;
}
