import { IsInt, IsOptional, Min } from 'class-validator';

export class UpdateInventoryDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  units?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minStock?: number;
}
