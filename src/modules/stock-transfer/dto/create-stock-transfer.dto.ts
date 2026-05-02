import { BloodGroup } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateStockTransferDto {
  @IsString()
  fromBranchId!: string;

  @IsString()
  toBranchId!: string;

  @IsEnum(BloodGroup)
  bloodGroup!: BloodGroup;

  @IsInt()
  @Min(1)
  units!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
