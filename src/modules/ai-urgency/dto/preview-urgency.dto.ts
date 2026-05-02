import { BloodGroup, UrgencyLevel } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

export class PreviewUrgencyDto {
  @IsEnum(BloodGroup)
  blood!: BloodGroup;

  @IsNumber()
  @Min(1)
  @Max(20)
  quantity!: number;

  @IsDateString()
  dateTime!: string;

  @IsOptional()
  @IsEnum(UrgencyLevel)
  urgencyLevel?: UrgencyLevel;

  @IsOptional()
  @IsString()
  @Length(0, 1000)
  patientProblem?: string;

  @IsOptional()
  @IsBoolean()
  isRareGroup?: boolean;
}
