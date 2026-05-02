import { IsString } from "class-validator"

export class BkashExecutePaymentDto {
  @IsString()
  paymentID!: string
}
