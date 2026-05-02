import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/* ------------------------------------------------------------------ */
/*  Email Service – Resend / SendGrid integration                     */
/*  Supports: transactional emails, notification digests              */
/* ------------------------------------------------------------------ */

export interface EmailMessage {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
}

export interface EmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  private readonly enabled: boolean;
  private readonly provider: string;
  private readonly apiKey: string;
  private readonly defaultFrom: string;
  private readonly resendApiUrl = 'https://api.resend.com/emails';

  constructor(private readonly configService: ConfigService) {
    this.enabled = this.configService.get<string>('EMAIL_ENABLED') === 'true';
    this.provider = this.configService.get<string>('EMAIL_PROVIDER') ?? 'resend';
    this.apiKey =
      this.configService.get<string>('RESEND_API_KEY') ??
      this.configService.get<string>('EMAIL_API_KEY') ??
      '';
    this.defaultFrom =
      this.configService.get<string>('EMAIL_FROM') ??
      'BloodFlow <noreply@bloodflow.app>';

    if (this.enabled) {
      this.logger.log(`Email service enabled (provider: ${this.provider})`);
    } else {
      this.logger.warn(
        'Email service is DISABLED. Set EMAIL_ENABLED=true to enable.',
      );
    }
  }

  /**
   * Send an email using the configured provider.
   */
  async send(message: EmailMessage): Promise<EmailResult> {
    if (!this.enabled) {
      this.logger.debug(
        `Email disabled – would have sent to ${Array.isArray(message.to) ? message.to.join(', ') : message.to}: "${message.subject}"`,
      );
      return { success: false, error: 'EMAIL_DISABLED' };
    }

    if (!this.apiKey) {
      this.logger.error('Email API key is not configured.');
      return { success: false, error: 'MISSING_API_KEY' };
    }

    try {
      switch (this.provider) {
        case 'resend':
          return await this.sendViaResend(message);
        default:
          return await this.sendViaResend(message);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Email send failed: ${msg}`);
      return { success: false, error: msg };
    }
  }

  /**
   * Send an email to multiple recipients individually (not BCC).
   */
  async sendBulk(
    recipients: string[],
    subject: string,
    html: string,
    text?: string,
  ): Promise<EmailResult[]> {
    const results: EmailResult[] = [];

    for (const recipient of recipients) {
      const result = await this.send({
        to: recipient,
        subject,
        html,
        text,
      });
      results.push(result);
    }

    const sent = results.filter((r) => r.success).length;
    this.logger.log(
      `Bulk email: ${sent}/${results.length} sent successfully.`,
    );

    return results;
  }

  /* ---------- Template Helpers ---------- */

  /**
   * Send a blood request alert email to a donor.
   */
  async sendBloodRequestAlert(params: {
    to: string;
    donorName: string;
    bloodGroup: string;
    hospitalName: string;
    requestTitle: string;
    requestSlug: string;
    urgencyLevel: string;
    frontendUrl: string;
  }): Promise<EmailResult> {
    const urgencyColors: Record<string, string> = {
      CRITICAL: '#dc2626',
      URGENT: '#f59e0b',
      NORMAL: '#3b82f6',
    };

    const color = urgencyColors[params.urgencyLevel] ?? '#3b82f6';

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: ${color}; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="color: white; margin: 0; font-size: 24px;">🩸 Blood Request Alert</h1>
        </div>
        <div style="padding: 20px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Dear <strong>${params.donorName}</strong>,</p>
          <p>A blood request matching your profile has been posted:</p>
          <div style="background: #f9fafb; padding: 16px; border-radius: 8px; margin: 16px 0;">
            <p style="margin: 0 0 8px;"><strong>Blood Group:</strong> ${params.bloodGroup}</p>
            <p style="margin: 0 0 8px;"><strong>Hospital:</strong> ${params.hospitalName}</p>
            <p style="margin: 0 0 8px;"><strong>Urgency:</strong> <span style="color: ${color}; font-weight: bold;">${params.urgencyLevel}</span></p>
            <p style="margin: 0;"><strong>Details:</strong> ${params.requestTitle}</p>
          </div>
          <a href="${params.frontendUrl}/requests/${params.requestSlug}"
             style="display: inline-block; background: ${color}; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold;">
            View Request & Respond
          </a>
          <p style="margin-top: 20px; color: #6b7280; font-size: 14px;">
            You received this because you are a registered donor on BloodFlow.
            Your donation can save a life.
          </p>
        </div>
      </div>
    `;

    return this.send({
      to: params.to,
      subject: `[BloodFlow] ${params.urgencyLevel === 'CRITICAL' ? '🚨 CRITICAL' : '🩸'} Blood Request: ${params.bloodGroup} needed at ${params.hospitalName}`,
      html,
      text: `Blood Request Alert: ${params.bloodGroup} blood needed at ${params.hospitalName}. Urgency: ${params.urgencyLevel}. View: ${params.frontendUrl}/requests/${params.requestSlug}`,
    });
  }

  /**
   * Send a donation follow-up health check email.
   */
  async sendFollowUpHealthCheck(params: {
    to: string;
    donorName: string;
    donationDate: string;
    requestId: string;
    frontendUrl: string;
  }): Promise<EmailResult> {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: #059669; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="color: white; margin: 0; font-size: 24px;">💚 Post-Donation Health Check</h1>
        </div>
        <div style="padding: 20px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p>Dear <strong>${params.donorName}</strong>,</p>
          <p>Thank you for your blood donation on <strong>${params.donationDate}</strong>. Your contribution saves lives!</p>
          <p>We want to make sure you're feeling well after your donation. Please take a moment to complete a quick health check:</p>
          <a href="${params.frontendUrl}/eligibility?followUp=true&requestId=${params.requestId}"
             style="display: inline-block; background: #059669; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold;">
            Complete Health Check
          </a>
          <div style="margin-top: 20px; padding: 16px; background: #fef3c7; border-radius: 8px;">
            <p style="margin: 0; font-size: 14px;"><strong>⚠️ Post-Donation Tips:</strong></p>
            <ul style="margin: 8px 0 0; padding-left: 20px; font-size: 14px;">
              <li>Drink plenty of fluids for the next 24 hours</li>
              <li>Avoid strenuous exercise for the rest of the day</li>
              <li>Keep the bandage on for 4-6 hours</li>
              <li>If you feel dizzy, sit or lie down immediately</li>
            </ul>
          </div>
        </div>
      </div>
    `;

    return this.send({
      to: params.to,
      subject: '[BloodFlow] 💚 How are you feeling after your donation?',
      html,
      text: `Hi ${params.donorName}, thank you for donating blood on ${params.donationDate}. Please complete a quick health check: ${params.frontendUrl}/eligibility?followUp=true&requestId=${params.requestId}`,
    });
  }

  /**
   * Send a blood batch expiry alert email.
   */
  async sendBatchExpiryAlert(params: {
    to: string;
    branchName: string;
    batches: Array<{
      bloodGroup: string;
      units: number;
      expiresAt: string;
      batchId: string;
    }>;
    frontendUrl: string;
  }): Promise<EmailResult> {
    const batchRows = params.batches
      .map(
        (b) =>
          `<tr>
            <td style="padding: 8px; border-bottom: 1px solid #e5e7eb;">${b.bloodGroup}</td>
            <td style="padding: 8px; border-bottom: 1px solid #e5e7eb;">${b.units}</td>
            <td style="padding: 8px; border-bottom: 1px solid #e5e7eb;">${b.expiresAt}</td>
          </tr>`,
      )
      .join('');

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: #dc2626; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="color: white; margin: 0; font-size: 24px;">⚠️ Blood Batch Expiry Alert</h1>
        </div>
        <div style="padding: 20px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 8px 8px;">
          <p>The following blood batches at <strong>${params.branchName}</strong> are expiring soon:</p>
          <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
            <thead>
              <tr style="background: #f9fafb;">
                <th style="padding: 8px; text-align: left; border-bottom: 2px solid #e5e7eb;">Blood Group</th>
                <th style="padding: 8px; text-align: left; border-bottom: 2px solid #e5e7eb;">Units</th>
                <th style="padding: 8px; text-align: left; border-bottom: 2px solid #e5e7eb;">Expires</th>
              </tr>
            </thead>
            <tbody>${batchRows}</tbody>
          </table>
          <a href="${params.frontendUrl}/branch/inventory"
             style="display: inline-block; background: #dc2626; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold;">
            View Inventory
          </a>
          <p style="margin-top: 16px; color: #6b7280; font-size: 14px;">
            Please take action to use, transfer, or properly dispose of these batches before they expire.
          </p>
        </div>
      </div>
    `;

    return this.send({
      to: params.to,
      subject: `[BloodFlow] ⚠️ ${params.batches.length} blood batch(es) expiring soon at ${params.branchName}`,
      html,
      text: `Alert: ${params.batches.length} blood batch(es) at ${params.branchName} are expiring soon. Please check your inventory.`,
    });
  }

  /* ---------- Provider Implementations ---------- */

  private async sendViaResend(message: EmailMessage): Promise<EmailResult> {
    const body = {
      from: message.from ?? this.defaultFrom,
      to: Array.isArray(message.to) ? message.to : [message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      reply_to: message.replyTo,
    };

    const response = await fetch(this.resendApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      this.logger.error(`Resend API error: ${response.status} ${text}`);
      return { success: false, error: `Resend API error: ${response.status}` };
    }

    const data = (await response.json()) as { id: string };
    this.logger.debug(`Email sent via Resend: ${data.id}`);

    return { success: true, messageId: data.id };
  }

  /* ---------- Health Check ---------- */

  isEnabled(): boolean {
    return this.enabled;
  }

  async getHealth(): Promise<{
    enabled: boolean;
    provider: string;
    configured: boolean;
  }> {
    return {
      enabled: this.enabled,
      provider: this.provider,
      configured: !!this.apiKey,
    };
  }
}
