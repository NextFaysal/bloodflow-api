import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface SmsResult {
  success: boolean;
  messageId?: string;
  error?: string;
  phone: string;
}

export interface BulkSmsResponse {
  status: string;
  message_id?: string;
  error_message?: string;
}

export interface SmsDispatchResult {
  total: number;
  sent: number;
  failed: number;
  results: SmsResult[];
}

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  private readonly apiKey: string;
  private readonly senderId: string;
  private readonly apiUrl: string;
  private readonly enabled: boolean;
  private readonly provider: string;
  private readonly maxBatchSize: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.enabled = this.configService.get<string>('SMS_ENABLED') === 'true';
    this.provider = this.configService.get<string>('SMS_PROVIDER') ?? 'bulksmsbd';
    this.apiKey = this.configService.get<string>('SMS_API_KEY') ?? '';
    this.senderId = this.configService.get<string>('SMS_SENDER_ID') ?? 'BloodFlow';
    this.apiUrl = this.configService.get<string>('SMS_API_URL') ?? 'https://bulksmsbd.net/api/smsapi';
    this.maxBatchSize = Math.min(
      Math.max(1, Number(this.configService.get<string>('SMS_BATCH_SIZE') ?? '50')),
      200,
    );

    if (this.enabled) {
      this.logger.log(`SMS service enabled (provider: ${this.provider})`);
    } else {
      this.logger.warn('SMS service is DISABLED. Set SMS_ENABLED=true to enable.');
    }
  }

  /**
   * Send a single SMS message to one recipient.
   */
  async sendSms(phone: string, message: string): Promise<SmsResult> {
    if (!this.enabled) {
      this.logger.debug(`SMS disabled – would have sent to ${phone}: "${message.substring(0, 40)}…"`);
      return { success: false, error: 'SMS_DISABLED', phone };
    }

    const normalizedPhone = this.normalizePhone(phone);
    if (!normalizedPhone) {
      return { success: false, error: 'INVALID_PHONE', phone };
    }

    try {
      const result = await this.callProvider(normalizedPhone, message);
      return result;
    } catch (error) {
      const msg = (error as Error).message;
      this.logger.error(`SMS send failed for ${normalizedPhone}: ${msg}`);
      return { success: false, error: msg, phone: normalizedPhone };
    }
  }

  /**
   * Send the same SMS message to multiple recipients in batches.
   * Returns aggregated results.
   */
  async sendBulk(phoneNumbers: string[], message: string): Promise<SmsDispatchResult> {
    const results: SmsResult[] = [];

    // Deduplicate and normalize
    const uniquePhones = [...new Set(phoneNumbers)]
      .map((p) => this.normalizePhone(p))
      .filter((p): p is string => p !== null);

    if (!this.enabled) {
      this.logger.debug(
        `SMS disabled – would have sent to ${uniquePhones.length} recipients: "${message.substring(0, 40)}…"`,
      );
      return {
        total: uniquePhones.length,
        sent: 0,
        failed: uniquePhones.length,
        results: uniquePhones.map((phone) => ({
          success: false,
          error: 'SMS_DISABLED',
          phone,
        })),
      };
    }

    // Process in batches to avoid API rate limits
    for (let i = 0; i < uniquePhones.length; i += this.maxBatchSize) {
      const batch = uniquePhones.slice(i, i + this.maxBatchSize);

      const batchResults = await Promise.allSettled(
        batch.map((phone) => this.callProvider(phone, message)),
      );

      for (let j = 0; j < batchResults.length; j++) {
        const settled = batchResults[j];
        if (settled.status === 'fulfilled') {
          results.push(settled.value);
        } else {
          results.push({
            success: false,
            error: settled.reason?.message ?? 'UNKNOWN',
            phone: batch[j],
          });
        }
      }

      // Small delay between batches to respect rate limits
      if (i + this.maxBatchSize < uniquePhones.length) {
        await this.delay(500);
      }
    }

    const sent = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;

    this.logger.log(`Bulk SMS complete: ${sent} sent, ${failed} failed out of ${uniquePhones.length}`);

    return { total: uniquePhones.length, sent, failed, results };
  }

  /**
   * Look up phone numbers for a list of user IDs.
   * Returns a map of userId → phone number.
   */
  async getPhoneNumbersForUsers(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();

    const users = await this.prisma.user.findMany({
      where: {
        id: { in: userIds },
        isActive: true,
        isBanned: false,
        numberVerified: true,
      },
      select: {
        id: true,
        number: true,
      },
    });

    const map = new Map<string, string>();
    for (const user of users) {
      map.set(user.id, user.number);
    }
    return map;
  }

  /**
   * Call the configured SMS provider API.
   */
  private async callProvider(phone: string, message: string): Promise<SmsResult> {
    switch (this.provider) {
      case 'bulksmsbd':
        return this.callBulkSmsBd(phone, message);
      case 'sslcommerz':
        return this.callSslCommerz(phone, message);
      case 'twilio':
        return this.callTwilio(phone, message);
      default:
        return this.callBulkSmsBd(phone, message);
    }
  }

  /**
   * BulkSMSBD API integration (Bangladesh-focused provider).
   * API docs: https://bulksmsbd.net/api-v3-documentation
   */
  private async callBulkSmsBd(phone: string, message: string): Promise<SmsResult> {
    if (!this.apiKey) {
      this.logger.warn('SMS_API_KEY not configured');
      return { success: false, error: 'NO_API_KEY', phone };
    }

    try {
      const body = new URLSearchParams({
        api_key: this.apiKey,
        type: 'text',
        senderid: this.senderId,
        number: phone,
        message: message,
      });

      const response = await fetch(this.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      });

      const data = (await response.json()) as BulkSmsResponse;

      if (response.ok && data.status === 'SUCCESS') {
        this.logger.debug(`SMS sent to ${phone} (id: ${data.message_id ?? 'n/a'})`);
        return { success: true, messageId: data.message_id, phone };
      }

      const errorMsg = data.error_message ?? `HTTP ${response.status}: ${JSON.stringify(data)}`;
      this.logger.warn(`BulkSMSBD error for ${phone}: ${errorMsg}`);
      return { success: false, error: errorMsg, phone };
    } catch (error) {
      const msg = (error as Error).message;
      this.logger.error(`BulkSMSBD request failed for ${phone}: ${msg}`);
      return { success: false, error: msg, phone };
    }
  }

  /**
   * SSLCommerz SMS API integration (alternative Bangladesh provider).
   * API docs: https://developer.sslcommerz.com/sms-api
   */
  private async callSslCommerz(phone: string, message: string): Promise<SmsResult> {
    const sslApiUrl =
      this.configService.get<string>('SMS_API_URL') ?? 'https://smsplus.sslwireless.com/api/v3/send-sms';

    if (!this.apiKey) {
      return { success: false, error: 'NO_API_KEY', phone };
    }

    const sslSid = this.configService.get<string>('SMS_SSL_SID') ?? '';
    const sslCsmsId = `bf-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

    try {
      const body = new URLSearchParams({
        apiToken: this.apiKey,
        sid: sslSid,
        csms_id: sslCsmsId,
        msisdn: phone,
        sms: message,
      });

      const response = await fetch(sslApiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      });

      const data = (await response.json()) as { status?: string; message_id?: string; error_message?: string };

      if (response.ok && data.status === 'SUCCESS') {
        return { success: true, messageId: data.message_id ?? sslCsmsId, phone };
      }

      return {
        success: false,
        error: data.error_message ?? `HTTP ${response.status}`,
        phone,
      };
    } catch (error) {
      return { success: false, error: (error as Error).message, phone };
    }
  }

  /**
   * Twilio API integration (international provider).
   * Can be used for testing or international deployment.
   */
  private async callTwilio(phone: string, message: string): Promise<SmsResult> {
    const accountSid = this.configService.get<string>('SMS_TWILIO_ACCOUNT_SID') ?? '';
    const authToken = this.configService.get<string>('SMS_TWILIO_AUTH_TOKEN') ?? '';
    const fromNumber = this.configService.get<string>('SMS_TWILIO_FROM_NUMBER') ?? '';

    if (!accountSid || !authToken || !fromNumber) {
      return { success: false, error: 'TWILIO_NOT_CONFIGURED', phone };
    }

    try {
      const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;

      const body = new URLSearchParams({
        From: fromNumber,
        To: phone,
        Body: message,
      });

      const response = await fetch(twilioUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
        },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      });

      const data = (await response.json()) as { sid?: string; error_message?: string };

      if (response.ok && data.sid) {
        return { success: true, messageId: data.sid, phone };
      }

      return {
        success: false,
        error: data.error_message ?? `HTTP ${response.status}`,
        phone,
      };
    } catch (error) {
      return { success: false, error: (error as Error).message, phone };
    }
  }

  /**
   * Normalize a Bangladesh phone number to international format (+880...).
   * Accepts: 01712345678, +8801712345678, 8801712345678, 1712345678
   * Returns: 8801712345678 (without + for API calls)
   */
  private normalizePhone(phone: string): string | null {
    if (!phone || typeof phone !== 'string') return null;

    // Strip all whitespace, dashes, dots, parentheses
    let cleaned = phone.replace(/[\s\-().]/g, '');

    // Remove leading +
    if (cleaned.startsWith('+')) {
      cleaned = cleaned.substring(1);
    }

    // Local format: 01712345678 → 8801712345678
    if (cleaned.startsWith('0')) {
      cleaned = '88' + cleaned;
    }

    // Short format without leading 0: 1712345678 → 8801712345678
    if (cleaned.length === 10 && /^1[3-9]\d{8}$/.test(cleaned)) {
      cleaned = '880' + cleaned;
    }

    // Validate: should be 880 followed by 10 digits (total 13)
    if (/^8801[3-9]\d{8}$/.test(cleaned)) {
      return cleaned;
    }

    // Accept other international formats as-is if they look valid
    if (/^\d{10,15}$/.test(cleaned)) {
      return cleaned;
    }

    this.logger.warn(`Invalid phone number format: ${phone}`);
    return null;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
