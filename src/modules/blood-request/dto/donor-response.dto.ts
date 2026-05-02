import { DonorStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class RespondToRequestDto {
  @IsOptional()
  @IsInt()
  eta?: number;
}

export class UpdateDonorStatusDto {
  @IsEnum(DonorStatus)
  status!: DonorStatus;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  donationPostContent?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  donationMediaUrls?: string[];
}
