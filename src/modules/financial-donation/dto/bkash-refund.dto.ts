import { IsNumber, IsOptional, IsString, MaxLength, Min } from "class-validator"

export class BkashRefundDto {
  @IsString()
  paymentID!: string

  @IsString()
  trxID!: string

  @IsNumber()
  @Min(1)
  amount!: number

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string
}
