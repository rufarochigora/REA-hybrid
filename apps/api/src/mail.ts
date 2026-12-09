import nodemailer from 'nodemailer';
import type { Env } from './env';

export interface Mailer { send(to: string, subject: string, text: string): Promise<void> }

export function createMailer(env: Env): Mailer {
  if (!env.SMTP_HOST) {
    return {
      async send(to, subject, text) {
        // Development fallback only (production refuses to start without SMTP_HOST).
        console.log(`\n[DEV MAIL - SMTP not configured]\nTo: ${to}\nSubject: ${subject}\n${text}\n`);
      },
    };
  }
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    tls: env.SMTP_ALLOW_SELF_SIGNED ? { rejectUnauthorized: false } : undefined,
  });
  return { async send(to, subject, text) { await transport.sendMail({ from: env.MAIL_FROM, to, subject, text }); } };
}
