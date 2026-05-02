import { IsBoolean, IsNumber, IsOptional, IsString, Length } from 'class-validator';

export class CreateHospitalDto {
  @IsString()
  @Length(2, 200)
  name!: string;

  @IsString()
  @Length(2, 200)
  slug!: string;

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

  @IsString()
  address!: string;

  @IsOptional()
  @IsString()
  contact?: string;

  @IsNumber()
  latitude!: number;

  @IsNumber()
  longitude!: number;

  @IsOptional()
  @IsBoolean()
  isVerified?: boolean;
}

export class UpdateHospitalDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  slug?: string;

  @IsOptional()
  @IsString()
  @Length(2, 200)
  name?: string;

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
  @Length(2, 80)
  thana?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  contact?: string;

  @IsOptional()
  @IsNumber()
  latitude?: number;

  @IsOptional()
  @IsNumber()
  longitude?: number;

  @IsOptional()
  @IsBoolean()
  isVerified?: boolean;
}

