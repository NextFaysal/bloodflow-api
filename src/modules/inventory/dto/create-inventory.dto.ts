import { BloodGroup } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class CreateInventoryDto {
  @IsString()
  branchId!: string;

  @IsEnum(BloodGroup)
  bloodGroup!: BloodGroup;

  @IsOptional()
  @IsInt()
  @Min(0)
  units?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minStock?: number;
}
