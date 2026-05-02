import {
  BloodGroup,
  BloodRequestStatus,
  Gender,
  UrgencyLevel,
} from '@prisma/client';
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

export class UpdateBloodRequestDto {
  @IsOptional()
  @IsString()
  @Length(3, 80)
  @Matches(/^[a-z0-9-]+$/)
  slug?: string;

  @IsOptional()
  @IsString()
  @Length(5, 160)
  title?: string;

  @IsOptional()
  @IsEnum(BloodGroup)
  blood?: BloodGroup;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(20)
  quantity?: number;

  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @IsOptional()
  @IsString()
  @Length(5, 30)
  contact?: string;

  @IsOptional()
  @IsString()
  hospitalId?: string | null;

  @IsOptional()
  @IsString()
  @Length(2, 160)
  hospitalName?: string;

  @IsOptional()
  @IsString()
  branchId?: string;

  @IsOptional()
  @IsNumber()
  latitude?: number;

  @IsOptional()
  @IsNumber()
  longitude?: number;

  @IsOptional()
  @IsString()
  @Length(5, 1000)
  patientProblem?: string;

  @IsOptional()
  @IsDateString()
  dateTime?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  image?: string[];

  @IsOptional()
  @IsEnum(UrgencyLevel)
  urgencyLevel?: UrgencyLevel;

  @IsOptional()
  @IsEnum(BloodRequestStatus)
  status?: BloodRequestStatus;
}
