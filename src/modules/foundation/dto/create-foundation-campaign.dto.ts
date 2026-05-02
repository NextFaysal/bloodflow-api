import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Min,
} from 'class-validator';

export class CreateFoundationCampaignDto {
  @IsString()
  @Length(3, 140)
  title!: string;

  @IsOptional()
  @IsString()
  @Length(2, 2000)
  description?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  targetUnits!: number;

  @IsDateString()
  startsAt!: string;

  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;
}

