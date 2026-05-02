import { BloodGroup, Gender } from '@prisma/client';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  Matches,
  MinLength,
} from 'class-validator';

export class BootstrapAdminDto {
  @IsString()
  secret!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @Matches(/^\+?[0-9]{10,15}$/)
  number!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsString()
  @Length(2, 100)
  name!: string;

  @IsEnum(BloodGroup)
  @IsOptional()
  blood?: BloodGroup;

  @IsEnum(Gender)
  @IsOptional()
  gender?: Gender;

  @IsDateString()
  @IsOptional()
  dob?: string;

  @IsString()
  @Length(2, 60)
  division!: string;

  @IsString()
  @Length(2, 60)
  district!: string;

  @IsOptional()
  @IsString()
  @Length(2, 80)
  thana?: string;

  @IsOptional()
  @IsString()
  @Length(5, 255)
  address?: string;
}


