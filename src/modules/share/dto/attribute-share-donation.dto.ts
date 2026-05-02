import { IsOptional, IsString } from 'class-validator';

export class AttributeShareDonationDto {
  @IsString()
  requestId!: string;

  @IsString()
  donorId!: string;

  @IsOptional()
  @IsString()
  sharerId?: string;
}
