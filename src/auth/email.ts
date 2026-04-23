import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';

interface PasswordResetEmailInput {
  to: string;
  resetUrl: string;
}

const writeEmailCapture = async (payload: Record<string, string>) => {
  const capturePath = process.env.PASSWORD_RESET_EMAIL_CAPTURE_PATH?.trim();
  if (!capturePath) {
    return;
  }

  await mkdir(path.dirname(capturePath), { recursive: true });
  await appendFile(capturePath, `${JSON.stringify(payload)}\n`, 'utf-8');
};

const getSmtpConfig = () => {
  const host = process.env.SMTP_HOST?.trim();
  const portRaw = process.env.SMTP_PORT?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const from = process.env.SMTP_FROM?.trim();

  if (!host || !portRaw || !user || !pass || !from) {
    return null;
  }

  const port = Number(portRaw);
  if (!Number.isFinite(port)) {
    return null;
  }

  return {
    host,
    port,
    user,
    pass,
    from,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
  };
};

const sendWithSmtp = async ({
  to,
  subject,
  body,
}: {
  to: string;
  subject: string;
  body: string;
}) => {
  const smtpConfig = getSmtpConfig();
  if (!smtpConfig) {
    return false;
  }

  const transporter = nodemailer.createTransport({
    host: smtpConfig.host,
    port: smtpConfig.port,
    secure: smtpConfig.secure,
    auth: {
      user: smtpConfig.user,
      pass: smtpConfig.pass,
    },
  });

  await transporter.sendMail({
    from: smtpConfig.from,
    to,
    subject,
    text: body,
  });

  return true;
};

export const sendPasswordResetEmail = async ({ to, resetUrl }: PasswordResetEmailInput) => {
  const subject = 'Reset your Juno password';
  const body = [
    'We received a request to reset your Juno account password.',
    '',
    'Follow these steps to change your password:',
    '1. Open the secure reset link below.',
    '2. Enter your new password and confirm it.',
    '3. Submit the form and sign in with your new password.',
    '',
    `Secure reset link: ${resetUrl}`,
    '',
    'For your security, this link expires soon and can only be used once.',
    'If you did not request this change, you can safely ignore this email.',
  ].join('\n');

  const payload = {
    to,
    subject,
    body,
    resetUrl,
    sentAt: new Date().toISOString(),
  };

  let sentWithSmtp = false;
  try {
    sentWithSmtp = await sendWithSmtp({ to, subject, body });
  } catch {
    sentWithSmtp = false;
  }

  if (!sentWithSmtp) {
    await writeEmailCapture(payload);
  }
};
