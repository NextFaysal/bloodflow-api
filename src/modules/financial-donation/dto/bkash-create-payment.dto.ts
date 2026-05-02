import { IsNumber, IsOptional, IsString, MaxLength, Min } from "class-validator"

export class BkashCreatePaymentDto {
  @IsNumber()
  @Min(1)
  amount!: number

  @IsOptional()
  @IsString()
  @MaxLength(50)
  payerReference?: string
}
