import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export enum ResolveModerationFlagStatus {
  RESOLVED = 'RESOLVED',
  DISMISSED = 'DISMISSED',
}

export class ResolveFlagDto {
  @IsEnum(ResolveModerationFlagStatus)
  status!: ResolveModerationFlagStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
