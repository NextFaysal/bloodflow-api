import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

/* ------------------------------------------------------------------ */
/*  bKash Payment Gateway Integration                                 */
/*  Supports: Tokenize (agreement-based) & Checkout (one-time) flows  */
/*  API Docs: https://developer.bkash.com                             */
/* ------------------------------------------------------------------ */

export interface BkashTokenResponse {
  id_token: string;
  token_type: string;
  expires_in: number;
  refresh_token: string;
}

export interface BkashCreatePaymentResponse {
  paymentID: string;
  createTime: string;
  orgLogo: string;
  orgName: string;
  transactionStatus: string;
  amount: string;
  currency: string;
  intent: string;
  merchantInvoiceNumber: string;
  bKashURL: string;
  callbackURL: string;
  successCallbackURL: string;
  failureCallbackURL: string;
  cancelledCallbackURL: string;
}

export interface BkashExecutePaymentResponse {
  paymentID: string;
  createTime: string;
  updateTime: string;
  trxID: string;
  transactionStatus: string;
  amount: string;
  currency: string;
  intent: string;
  merchantInvoiceNumber: string;
  payerType: string;
  payerAccount: string;
  customerMsisdn: string;
  agreementID?: string;
  paymentExecuteTime: string;
}

export interface BkashAgreementResponse {
  agreementID: string;
  agreementStatus: string;
  agreementCreateTime: string;
  agreementExecuteTime?: string;
  payerType: string;
  payerAccount: string;
  customerMsisdn: string;
  bKashURL: string;
  callbackURL: string;
  successCallbackURL: string;
  failureCallbackURL: string;
  cancelledCallbackURL: string;
}

type BkashMode = 'checkout' | 'tokenized';

@Injectable()
export class BkashService {
  private readonly logger = new Logger(BkashService.name);

  private readonly username: string;
  private readonly password: string;
  private readonly appKey: string;
  private readonly appSecret: string;
  private readonly baseUrl: string;
  private readonly enabled: boolean;
  private readonly mode: BkashMode;
  private readonly callbackUrl: string;

  private cachedToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.enabled = this.configService.get<string>('BKASH_ENABLED') === 'true';
    this.username = this.configService.get<string>('BKASH_USERNAME') ?? '';
    this.password = this.configService.get<string>('BKASH_PASSWORD') ?? '';
    this.appKey = this.configService.get<string>('BKASH_APP_KEY') ?? '';
    this.appSecret = this.configService.get<string>('BKASH_APP_SECRET') ?? '';
    this.baseUrl =
      this.configService.get<string>('BKASH_BASE_URL') ??
      'https://checkout.sandbox.bkash.com/v1.2.0-beta';
    this.mode =
      (this.configService.get<string>('BKASH_MODE') as BkashMode) ?? 'checkout';
    this.callbackUrl =
      this.configService.get<string>('BKASH_CALLBACK_URL') ??
      'http://localhost:4000/donations/financial/callback';

    if (this.enabled) {
      this.logger.log(`bKash payment gateway enabled (mode: ${this.mode})`);
    } else {
      this.logger.warn(
        'bKash payment gateway is DISABLED. Set BKASH_ENABLED=true to enable.',
      );
    }
  }

  /* ---------- Token Management ---------- */

  private async getToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.tokenExpiresAt) {
      return this.cachedToken;
    }

    const url = `${this.baseUrl}/tokenized/checkout/token`;
    const body = {
      app_key: this.appKey,
      app_secret: this.appSecret,
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        username: this.username,
        password: this.password,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      this.logger.error(`bKash token request failed: ${response.status} ${text}`);
      throw new ServiceUnavailableException('Failed to authenticate with bKash.');
    }

    const data = (await response.json()) as BkashTokenResponse;
    this.cachedToken = data.id_token;
    // Expire 5 minutes early for safety margin
    this.tokenExpiresAt = Date.now() + (data.expires_in - 300) * 1000;

    return this.cachedToken!;
  }

  /* ---------- Checkout (One-Time Payment) ---------- */

  /**
   * Create a bKash checkout payment.
   * Returns the bKash payment URL that the frontend should redirect the user to.
   */
  async createCheckoutPayment(params: {
    donationId: string;
    amount: number;
    merchantInvoiceNumber: string;
    payerReference?: string;
  }): Promise<BkashCreatePaymentResponse> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('bKash payment gateway is not enabled.');
    }

    const token = await this.getToken();
    const url = `${this.baseUrl}/checkout/payment/create`;

    const body = {
      mode: '0011',
      payerReference: params.payerReference ?? 'BloodFlowDonor',
      callbackURL: this.callbackUrl,
      amount: params.amount.toString(),
      currency: 'BDT',
      intent: 'sale',
      merchantInvoiceNumber: params.merchantInvoiceNumber,
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: token,
        'x-app-key': this.appKey,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      this.logger.error(`bKash create payment failed: ${response.status} ${text}`);
      throw new ServiceUnavailableException('Failed to create bKash payment.');
    }

    const data = (await response.json()) as BkashCreatePaymentResponse;

    // Store paymentID on the donation record
    await this.prisma.financialDonation.update({
      where: { id: params.donationId },
      data: {
        bkashPaymentId: data.paymentID,
        gatewayMetadata: {
          paymentID: data.paymentID,
          createTime: data.createTime,
          merchantInvoiceNumber: data.merchantInvoiceNumber,
          bKashURL: data.bKashURL,
        } as Prisma.InputJsonValue,
      },
    });

    return data;
  }

  /**
   * Execute a bKash checkout payment after user completes the flow.
   * Called from the callback handler.
   */
  async executeCheckoutPayment(
    paymentId: string,
  ): Promise<BkashExecutePaymentResponse> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('bKash payment gateway is not enabled.');
    }

    const token = await this.getToken();
    const url = `${this.baseUrl}/checkout/payment/execute`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: token,
        'x-app-key': this.appKey,
      },
      body: JSON.stringify({ paymentID: paymentId }),
    });

    if (!response.ok) {
      const text = await response.text();
      this.logger.error(
        `bKash execute payment failed: ${response.status} ${text}`,
      );
      throw new ServiceUnavailableException('Failed to execute bKash payment.');
    }

    const data = (await response.json()) as BkashExecutePaymentResponse;

    // Update the donation record based on transaction status
    await this.updateDonationFromBkash(paymentId, data);

    return data;
  }

  /* ---------- Tokenized (Agreement-Based) Payment ---------- */

  /**
   * Create a bKash agreement for tokenized recurring payments.
   * Returns the bKash URL for the user to approve the agreement.
   */
  async createAgreement(params: {
    payerReference: string;
    donationId: string;
  }): Promise<BkashAgreementResponse> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('bKash payment gateway is not enabled.');
    }

    const token = await this.getToken();
    const url = `${this.baseUrl}/tokenized/checkout/create`;

    const body = {
      mode: '0001',
      payerReference: params.payerReference,
      callbackURL: this.callbackUrl,
      agreementID: '',
      amount: '0',
      currency: 'BDT',
      intent: 'sale',
      merchantInvoiceNumber: `AGR-${params.donationId}`,
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: token,
        'x-app-key': this.appKey,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      this.logger.error(`bKash create agreement failed: ${response.status} ${text}`);
      throw new ServiceUnavailableException('Failed to create bKash agreement.');
    }

    const data = (await response.json()) as BkashAgreementResponse;

    await this.prisma.financialDonation.update({
      where: { id: params.donationId },
      data: {
        bkashPayerRef: params.payerReference,
        gatewayMetadata: {
          agreementID: data.agreementID,
          agreementStatus: data.agreementStatus,
          payerAccount: data.payerAccount,
        } as Prisma.InputJsonValue,
      },
    });

    return data;
  }

  /**
   * Execute a tokenized payment using an existing agreement.
   */
  async executeTokenizedPayment(params: {
    agreementId: string;
    amount: number;
    donationId: string;
    merchantInvoiceNumber: string;
  }): Promise<BkashCreatePaymentResponse> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('bKash payment gateway is not enabled.');
    }

    const token = await this.getToken();
    const url = `${this.baseUrl}/tokenized/checkout/create`;

    const body = {
      mode: '0001',
      payerReference: '',
      callbackURL: this.callbackUrl,
      agreementID: params.agreementId,
      amount: params.amount.toString(),
      currency: 'BDT',
      intent: 'sale',
      merchantInvoiceNumber: params.merchantInvoiceNumber,
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: token,
        'x-app-key': this.appKey,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      this.logger.error(
        `bKash tokenized payment failed: ${response.status} ${text}`,
      );
      throw new ServiceUnavailableException(
        'Failed to create tokenized bKash payment.',
      );
    }

    const data = (await response.json()) as BkashCreatePaymentResponse;

    await this.prisma.financialDonation.update({
      where: { id: params.donationId },
      data: {
        bkashPaymentId: data.paymentID,
        bkashAgreementId: params.agreementId,
        gatewayMetadata: {
          paymentID: data.paymentID,
          agreementID: params.agreementId,
          createTime: data.createTime,
          merchantInvoiceNumber: data.merchantInvoiceNumber,
          bKashURL: data.bKashURL,
        } as Prisma.InputJsonValue,
      },
    });

    return data;
  }

  /* ---------- Query Payment ---------- */

  /**
   * Query the current status of a bKash payment.
   */
  async queryPayment(paymentId: string): Promise<Record<string, unknown>> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('bKash payment gateway is not enabled.');
    }

    const token = await this.getToken();
    const url = `${this.baseUrl}/checkout/payment/query`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: token,
        'x-app-key': this.appKey,
      },
      body: JSON.stringify({ paymentID: paymentId }),
    });

    if (!response.ok) {
      const text = await response.text();
      this.logger.error(`bKash query payment failed: ${response.status} ${text}`);
      throw new ServiceUnavailableException('Failed to query bKash payment.');
    }

    return response.json() as Promise<Record<string, unknown>>;
  }

  /* ---------- Refund ---------- */

  /**
   * Refund a completed bKash payment.
   */
  async refundPayment(params: {
    paymentId: string;
    trxId: string;
    amount: number;
    reason?: string;
  }): Promise<Record<string, unknown>> {
    if (!this.enabled) {
      throw new ServiceUnavailableException('bKash payment gateway is not enabled.');
    }

    const token = await this.getToken();
    const url = `${this.baseUrl}/checkout/payment/refund`;

    const body = {
      paymentID: params.paymentId,
      trxID: params.trxId,
      amount: params.amount.toString(),
      currency: 'BDT',
      reason: params.reason ?? 'Refund requested by BloodFlow admin',
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        authorization: token,
        'x-app-key': this.appKey,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      this.logger.error(`bKash refund failed: ${response.status} ${text}`);
      throw new ServiceUnavailableException('Failed to refund bKash payment.');
    }

    const data = (await response.json()) as Record<string, unknown>;

    // Update donation status to FAILED on successful refund
    if (data['transactionStatus'] === 'Refunded') {
      await this.prisma.financialDonation.updateMany({
        where: { bkashPaymentId: params.paymentId },
        data: {
          status: PaymentStatus.FAILED,
          gatewayMetadata: {
            refundTrxID: data['refundTrxID'],
            refundAmount: params.amount,
            refundReason: params.reason,
            refundedAt: new Date().toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
    }

    return data;
  }

  /* ---------- Internal Helpers ---------- */

  private async updateDonationFromBkash(
    paymentId: string,
    data: BkashExecutePaymentResponse,
  ): Promise<void> {
    const statusMap: Record<string, PaymentStatus> = {
      Completed: PaymentStatus.COMPLETED,
      'Committed Against Liability': PaymentStatus.COMPLETED,
      Pending: PaymentStatus.PENDING,
      Failed: PaymentStatus.FAILED,
      Cancelled: PaymentStatus.FAILED,
      Expired: PaymentStatus.FAILED,
    };

    const donationStatus = statusMap[data.transactionStatus] ?? PaymentStatus.PENDING;

    await this.prisma.financialDonation.updateMany({
      where: { bkashPaymentId: paymentId },
      data: {
        status: donationStatus,
        transactionId: data.trxID,
        bkashPayerPhone: data.customerMsisdn ?? data.payerAccount,
        bkashAgreementId: data.agreementID,
        donatedAt:
          donationStatus === PaymentStatus.COMPLETED
            ? new Date(data.paymentExecuteTime ?? Date.now())
            : null,
        gatewayMetadata: {
          paymentID: data.paymentID,
          trxID: data.trxID,
          transactionStatus: data.transactionStatus,
          amount: data.amount,
          currency: data.currency,
          payerAccount: data.payerAccount,
          customerMsisdn: data.customerMsisdn,
          paymentExecuteTime: data.paymentExecuteTime,
        } as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Check if bKash gateway is enabled and configured.
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Get gateway health status.
   */
  async getHealth(): Promise<{
    enabled: boolean;
    mode: string;
    configured: boolean;
    tokenValid: boolean;
  }> {
    const configured = !!(
      this.username &&
      this.password &&
      this.appKey &&
      this.appSecret
    );

    let tokenValid = false;
    if (this.enabled && configured) {
      try {
        await this.getToken();
        tokenValid = true;
      } catch {
        tokenValid = false;
      }
    }

    return {
      enabled: this.enabled,
      mode: this.mode,
      configured,
      tokenValid,
    };
  }
}
