import nodemailer from 'nodemailer';
import { readEnv } from './config.ts';

export function createMailer() {
  const env = readEnv('SES_HOST', 'SES_PORT', 'SES_USER', 'SES_PASS', 'MAIL_FROM');
  return nodemailer.createTransport(
    {
      host: env.SES_HOST,
      port: Number(env.SES_PORT),
      secure: false,
      pool: true, // reuse one connection instead of logging in for every mail
      maxConnections: 1,
      requireTLS: true, // never send the password if STARTTLS is not available
      auth: { user: env.SES_USER, pass: env.SES_PASS },
    },
    { from: env.MAIL_FROM },
  );
}

// Checks the connection without sending mail; always closes the transport.
export async function verifyMailer(transport: { verify(): Promise<unknown>; close(): void }): Promise<void> {
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}
