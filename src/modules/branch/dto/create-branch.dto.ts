import { IsEmail, IsNumber, IsOptional, IsString, Length, Matches } from 'class-validator';

export class CreateBranchDto {
  @IsString()
  foundationId!: string;

  @IsString()
  @Length(3, 50)
  @Matches(/^[a-z0-9-]+$/)
  slug!: string;

  @IsString()
  @Length(2, 120)
  name!: string;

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
  @Length(5, 255)
  address!: string;

  @IsString()
  @Length(5, 30)
  contact!: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsNumber()
  latitude!: number;

  @IsNumber()
  longitude!: number;

  @IsOptional()
  @IsString()
  managerUserId?: string;
}


