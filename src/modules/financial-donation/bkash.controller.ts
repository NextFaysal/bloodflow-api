import { Body, Controller, Get, Post, Query, UseGuards } from "@nestjs/common"
import { ApiTags } from "@nestjs/swagger"
import { PaymentMethod } from "@prisma/client"
import { CurrentUser } from "../auth/decorators/current-user.decorator"
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard"
import { AuthUser } from "../auth/types/auth-user.type"
import { BkashService } from "./bkash.service"
import { BkashCreatePaymentDto } from "./dto/bkash-create-payment.dto"
import { BkashExecutePaymentDto } from "./dto/bkash-execute-payment.dto"
import { BkashRefundDto } from "./dto/bkash-refund.dto"
import { FinancialDonationService } from "./financial-donation.service"
import { Roles } from "../auth/decorators/roles.decorator"
import { RolesGuard } from "../auth/guards/roles.guard"
import { UserRole } from "@prisma/client"

@ApiTags("bKash Payment")
@Controller("donations/financial/bkash")
@UseGuards(JwtAuthGuard)
export class BkashController {
  constructor(
    private readonly bkashService: BkashService,
    private readonly financialDonationService: FinancialDonationService,
  ) {}

  /**
   * Create a bKash checkout payment.
   * This creates a FinancialDonation record in PENDING state and returns
   * the bKash payment URL for the frontend to redirect the user.
   */
  @Post("create")
  async createPayment(
    @CurrentUser() actor: AuthUser,
    @Body() dto: BkashCreatePaymentDto,
  ) {
    // Create the financial donation record first
    const donation = await this.financialDonationService.create(actor, {
      amount: dto.amount,
      method: PaymentMethod.BKASH,
    })

    const merchantInvoice = `BF-${donation.id.substring(0, 8)}-${Date.now()}`

    // Create bKash payment
    const bkashResponse = await this.bkashService.createCheckoutPayment({
      donationId: donation.id,
      amount: dto.amount,
      merchantInvoiceNumber: merchantInvoice,
      payerReference: dto.payerReference,
    })

    return {
      donation,
      bkash: bkashResponse,
    }
  }

  /**
   * Execute/complete a bKash payment after user returns from bKash.
   * Called by the frontend callback handler.
   */
  @Post("execute")
  async executePayment(@Body() dto: BkashExecutePaymentDto) {
    const result = await this.bkashService.executeCheckoutPayment(dto.paymentID)
    return result
  }

  /**
   * Handle bKash callback redirect.
   * bKash redirects here after payment flow (success/failure/cancel).
   */
  @Get("callback")
  async handleCallback(
    @Query("paymentID") paymentID?: string,
    @Query("status") status?: string,
  ) {
    if (!paymentID) {
      return { status: "error", message: "Missing paymentID parameter." }
    }

    // If bKash indicates success, execute the payment to confirm
    if (status === "success") {
      try {
        const result = await this.bkashService.executeCheckoutPayment(paymentID)
        return { status: "success", data: result }
      } catch {
        return { status: "error", message: "Failed to execute payment." }
      }
    }

    // For failure/cancel, just query and return status
    try {
      const queryResult = await this.bkashService.queryPayment(paymentID)
      return { status: status ?? "unknown", data: queryResult }
    } catch {
      return {
        status: status ?? "unknown",
        message: "Failed to query payment.",
      }
    }
  }

  /**
   * Query a bKash payment status.
   */
  @Get("query")
  async queryPayment(@Query("paymentID") paymentID: string) {
    return this.bkashService.queryPayment(paymentID)
  }

  /**
   * Refund a bKash payment. Admin only.
   */
  @Post("refund")
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN_SYSTEM, UserRole.ADMIN_BF)
  async refundPayment(@Body() dto: BkashRefundDto) {
    return this.bkashService.refundPayment({
      paymentId: dto.paymentID,
      trxId: dto.trxID,
      amount: dto.amount,
      reason: dto.reason,
    })
  }

  /**
   * Get bKash gateway health status.
   */
  @Get("health")
  async getHealth() {
    return this.bkashService.getHealth()
  }
}
