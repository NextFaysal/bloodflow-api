import { IsDateString, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateBloodBatchDto {
  @IsString()
  inventoryId!: string;

  @IsInt()
  @Min(1)
  units!: number;

  @IsOptional()
  @IsString()
  donorId?: string;

  @IsDateString()
  collectedAt!: string;

  @IsDateString()
  expiresAt!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
