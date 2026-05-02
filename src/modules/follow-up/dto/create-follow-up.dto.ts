import { IsDateString, IsOptional, IsString } from 'class-validator';

export class CreateFollowUpDto {
  @IsString()
  userId!: string;

  @IsOptional()
  @IsString()
  requestId?: string;

  @IsOptional()
  @IsDateString()
  sentAt?: string;
}
