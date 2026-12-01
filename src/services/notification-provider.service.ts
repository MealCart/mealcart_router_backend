import nodemailer from 'nodemailer';
import { messaging as cfg } from '../config/delivery-messaging.js';

type ProviderDisposition = 'blocked' | 'failed' | 'unknown';

interface NotificationMessage {
  id: string;
  channel: string;
  recipient: string;
  body: string;
  subject: string;
}

interface SmtpError {
  code?: string;
  command?: string;
  responseCode?: number;
  response?: string;
  message?: string;
}

export class ProviderFailure extends Error {
  constructor(
    public disposition: ProviderDisposition,
    message: string,
  ) {
    super(message);
  }
}

export async function sendNotification(
  message: NotificationMessage,
): Promise<string> {
  if (message.channel === 'SMS') {
    if (
      !cfg.TWILIO_ACCOUNT_SID ||
      !cfg.TWILIO_AUTH_TOKEN ||
      !cfg.TWILIO_FROM_NUMBER
    ) {
      throw new ProviderFailure(
        'blocked',
        'Twilio environment variables are missing',
      );
    }

    let response: Response;

    try {
      response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
          cfg.TWILIO_ACCOUNT_SID,
        )}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization:
              'Basic ' +
              Buffer.from(
                `${cfg.TWILIO_ACCOUNT_SID}:${cfg.TWILIO_AUTH_TOKEN}`,
              ).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            To: message.recipient,
            From: cfg.TWILIO_FROM_NUMBER,
            Body: message.body,
          }),
          signal: AbortSignal.timeout(20000),
        },
      );
    } catch {
      throw new ProviderFailure(
        'unknown',
        'Twilio response was interrupted; check the Twilio console before any manual resend',
      );
    }

    const data: any = await response.json().catch(() => null);

    if (!response.ok) {
      throw new ProviderFailure(
        response.status >= 500 ? 'unknown' : 'failed',
        `Twilio rejected request (HTTP ${response.status}, code ${
          Number(data?.code) || 'unavailable'
        })`,
      );
    }

    if (!data?.sid) {
      throw new ProviderFailure(
        'unknown',
        'Twilio response did not include a message identifier',
      );
    }

    return String(data.sid);
  }

  if (!cfg.SMTP_USER || !cfg.SMTP_PASSWORD) {
    throw new ProviderFailure(
      'blocked',
      'SMTP environment variables are missing',
    );
  }

  const transport = nodemailer.createTransport({
    host: cfg.SMTP_HOST,
    port: cfg.SMTP_PORT,
    secure: cfg.SMTP_PORT === 465,
    requireTLS: true,
    auth: {
      user: cfg.SMTP_USER,
      pass: cfg.SMTP_PASSWORD,
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    logger: false,
    debug: false,
  });

  try {
    const result = await transport.sendMail({
      from: {
        name: cfg.EMAIL_FROM_NAME,
        address: cfg.EMAIL_FROM,
      },
      to: message.recipient,
      subject: message.subject.replace(/[\r\n]/g, ' '),
      text: message.body,
      messageId: `<mealcart-${message.id}@${
        cfg.EMAIL_FROM.split('@')[1] || 'mealcart.com.au'
      }>`,
    });

    if (!result.accepted?.length) {
      throw new ProviderFailure(
        'failed',
        'SMTP server rejected recipient',
      );
    }

    return String(result.messageId);
  } catch (error) {
    if (error instanceof ProviderFailure) {
      throw error;
    }

    const e = (error ?? {}) as SmtpError;

    // Record SMTP diagnostics without logging credentials or message bodies.
    console.error('SMTP notification rejected', {
      notificationId: message.id,
      host: cfg.SMTP_HOST,
      port: cfg.SMTP_PORT,
      from: cfg.EMAIL_FROM,
      authenticationUser: cfg.SMTP_USER,
      code: e.code,
      command: e.command,
      responseCode: e.responseCode,
      response: e.response,
      message: e.message,
    });

    // Preserve the existing classification and automatic-retry behaviour.
    const disposition: ProviderDisposition =
      e.responseCode && e.responseCode >= 500
        ? 'failed'
        : e.code === 'EAUTH'
          ? 'blocked'
          : 'unknown';

    const detail = String(
      e.response || e.message || 'No SMTP error details returned',
    )
      .replace(/[\r\n]+/g, ' ')
      .slice(0, 2000);

    const code = e.code || 'send interrupted';
    const responseCode = e.responseCode
      ? ` (${e.responseCode})`
      : '';
    const command = e.command ? ` during ${e.command}` : '';

    const retryNote =
      disposition === 'unknown'
        ? '; uncertain sends are never retried automatically'
        : '';

    throw new ProviderFailure(
      disposition,
      `SMTP ${code}${responseCode}${command}: ${detail}${retryNote}`,
    );
  } finally {
    transport.close();
  }
}