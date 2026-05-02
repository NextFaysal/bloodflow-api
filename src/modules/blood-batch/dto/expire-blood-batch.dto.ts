import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ExpireBloodBatchDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
