import { BloodGroup, Gender } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  Matches,
  MinLength,
} from 'class-validator';

export class RegisterDto {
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
  blood!: BloodGroup;

  @IsEnum(Gender)
  gender!: Gender;

  @IsDateString()
  dob!: string;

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

  @IsOptional()
  @IsString()
  referredByCode?: string;

  @IsOptional()
  @IsBoolean()
  hasDonatedBefore?: boolean;

  @IsOptional()
  @IsDateString()
  lastDonationDate?: string;

  @IsOptional()
  @IsBoolean()
  isPublicProfile?: boolean;

  @IsOptional()
  @IsBoolean()
  showPhoneNumber?: boolean;

  @IsOptional()
  @IsBoolean()
  allowDirectMessages?: boolean;

  @IsOptional()
  @IsBoolean()
  allowFriendRequests?: boolean;
}

