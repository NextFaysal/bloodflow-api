import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class UpdateFoundationDto {
  @IsOptional()
  @IsString()
  @Length(3, 50)
  @Matches(/^[a-z0-9-]+$/)
  slug?: string;

  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  logo?: string;

  @IsOptional()
  @IsString()
  website?: string;

  @IsOptional()
  @IsString()
  @Length(5, 30)
  contact?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @Length(5, 255)
  address?: string;

  @IsOptional()
  @IsString()
  @Length(2, 60)
  division?: string;

  @IsOptional()
  @IsString()
  @Length(2, 60)
  district?: string;

  @IsOptional()
  @IsString()
  @Length(2, 60)
  thana?: string;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(10)
  publicMemberLimit?: number;

  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(20)
  publicBranchLimit?: number;

  @IsOptional()
  @IsBoolean()
  publicShowBranches?: boolean;

  @IsOptional()
  @IsBoolean()
  publicShowCampaigns?: boolean;

  @IsOptional()
  @IsBoolean()
  isVerified?: boolean;
}

