import { BranchVerificationStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReviewBranchVerificationDto {
  @IsEnum(BranchVerificationStatus)
  status!: BranchVerificationStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
