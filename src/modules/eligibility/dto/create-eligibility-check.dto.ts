import { EligibilityResult } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateEligibilityCheckDto {
  @IsOptional()
  @IsDateString()
  lastDonation?: string;

  @IsNumber()
  @Min(1)
  weight!: number;

  @IsBoolean()
  recentIllness!: boolean;

  @IsBoolean()
  onMedication!: boolean;

  @IsBoolean()
  recentSurgery!: boolean;

  @IsOptional()
  @IsString()
  recentTravel?: string;
}
