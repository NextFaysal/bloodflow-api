import { BloodGroup, Gender, UrgencyLevel } from '@prisma/client';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class CreateBloodRequestDto {
  @IsString()
  @Length(3, 80)
  @Matches(/^[a-z0-9-]+$/)
  slug!: string;

  @IsString()
  @Length(5, 160)
  title!: string;

  @IsEnum(BloodGroup)
  blood!: BloodGroup;

  @IsNumber()
  @Min(1)
  @Max(20)
  quantity!: number;

  @IsString()
  @Length(2, 120)
  name!: string;

  @IsEnum(Gender)
  gender!: Gender;

  @IsString()
  @Length(5, 30)
  contact!: string;

  @IsOptional()
  @IsString()
  hospitalId?: string;

  @IsString()
  @Length(2, 160)
  hospitalName!: string;

  @IsOptional()
  @IsString()
  branchId?: string;

  @IsNumber()
  latitude!: number;

  @IsNumber()
  longitude!: number;

  @IsString()
  @Length(5, 1000)
  patientProblem!: string;

  @IsDateString()
  dateTime!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  image?: string[];

  @IsOptional()
  @IsEnum(UrgencyLevel)
  urgencyLevel?: UrgencyLevel;
}
