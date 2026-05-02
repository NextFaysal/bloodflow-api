import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class DiscardBloodBatchDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  units?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
