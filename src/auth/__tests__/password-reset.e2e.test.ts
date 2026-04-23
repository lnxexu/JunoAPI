import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash, randomBytes, scryptSync } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const originalCwd = process.cwd();

type AppFactory = () => import('express').Express;

const hashPassword = (password: string) => {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
};

const hashResetToken = (token: string) => {
  return createHash('sha256').update(token).digest('hex');
};

const baseStore = {
  users: [] as Array<{
    id: string;
    email: string;
    name: string;
    companyName: string;
    plan: 'starter' | 'professional' | 'enterprise';
    createdAt: string;
    passwordHash: string;
    emailVerified: boolean;
    resetPasswordTokenHash?: string;
    resetPasswordTokenExpiresAt?: string;
  }>,
  conversations: [],
  messages: {},
  leads: [],
  knowledgeBase: [],
  integrations: [],
  settings: {
    aiEnabled: true,
  },
};

const seedStore = async (rootDir: string, store: typeof baseStore) => {
  const dataDir = path.join(rootDir, 'data');
  await mkdir(dataDir, { recursive: true });
  await writeFile(path.join(dataDir, 'store.json'), JSON.stringify(store, null, 2), 'utf-8');
};

const parseResetTokenFromCapture = async (capturePath: string) => {
  const raw = await readFile(capturePath, 'utf-8');
  const firstEntry = raw.trim().split('\n')[0];
  if (!firstEntry) {
    throw new Error('No captured reset email found.');
  }

  const parsed = JSON.parse(firstEntry) as { resetUrl: string };
  const token = parsed.resetUrl.split('/').pop();
  if (!token) {
    throw new Error('Reset token not found in URL.');
  }

  return decodeURIComponent(token);
};

const readFirstCapturedEmail = async (capturePath: string) => {
  const raw = await readFile(capturePath, 'utf-8');
  const firstEntry = raw.trim().split('\n')[0];
  if (!firstEntry) {
    throw new Error('No captured reset email found.');
  }

  return JSON.parse(firstEntry) as {
    to: string;
    subject: string;
    body: string;
    resetUrl: string;
  };
};

describe('Password recovery flow (e2e)', () => {
  let tempRoot = '';
  let capturePath = '';
  const originalEnv = {
    API_BASE_PATH: process.env.API_BASE_PATH,
    API_BEARER_TOKEN: process.env.API_BEARER_TOKEN,
    EMAIL_MX_LOOKUP_ENABLED: process.env.EMAIL_MX_LOOKUP_ENABLED,
    REQUIRE_HTTPS: process.env.REQUIRE_HTTPS,
    PASSWORD_RESET_EMAIL_CAPTURE_PATH: process.env.PASSWORD_RESET_EMAIL_CAPTURE_PATH,
    PASSWORD_RESET_URL_BASE: process.env.PASSWORD_RESET_URL_BASE,
  };

  const createTestApp = async () => {
    process.env.API_BASE_PATH = '/api';
    process.env.API_BEARER_TOKEN = '';
    process.env.EMAIL_MX_LOOKUP_ENABLED = 'false';
    process.env.REQUIRE_HTTPS = 'false';
    process.env.PASSWORD_RESET_EMAIL_CAPTURE_PATH = capturePath;
    process.env.PASSWORD_RESET_URL_BASE = 'https://app.example.com/reset-password';

    vi.resetModules();
    const module = await import('../../index.js');
    const createApp = module.createApp as AppFactory;
    return createApp();
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'junoapi-password-reset-'));
    capturePath = path.join(tempRoot, 'emails', 'reset-emails.jsonl');
    await seedStore(tempRoot, {
      ...structuredClone(baseStore),
      users: [
        {
          id: 'owner-1',
          email: 'owner@example.com',
          name: 'Owner User',
          companyName: 'Owner Co',
          plan: 'professional',
          createdAt: new Date().toISOString(),
          passwordHash: hashPassword('StrongPass123!'),
          emailVerified: true,
        },
      ],
    });
    process.chdir(tempRoot);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    process.env.API_BASE_PATH = originalEnv.API_BASE_PATH;
    process.env.API_BEARER_TOKEN = originalEnv.API_BEARER_TOKEN;
    process.env.EMAIL_MX_LOOKUP_ENABLED = originalEnv.EMAIL_MX_LOOKUP_ENABLED;
    process.env.REQUIRE_HTTPS = originalEnv.REQUIRE_HTTPS;
    process.env.PASSWORD_RESET_EMAIL_CAPTURE_PATH = originalEnv.PASSWORD_RESET_EMAIL_CAPTURE_PATH;
    process.env.PASSWORD_RESET_URL_BASE = originalEnv.PASSWORD_RESET_URL_BASE;
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('resets password successfully using emailed secure token', async () => {
    const app = await createTestApp();

    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'owner@example.com' })
      .expect(202);

    const capturedEmail = await readFirstCapturedEmail(capturePath);
    expect(capturedEmail.to).toBe('owner@example.com');
    expect(capturedEmail.subject).toBe('Reset your Juno password');
    expect(capturedEmail.body).toContain('Follow these steps to change your password:');
    expect(capturedEmail.body).toContain('1. Open the secure reset link below.');
    expect(capturedEmail.body).toContain('2. Enter your new password and confirm it.');
    expect(capturedEmail.body).toContain('3. Submit the form and sign in with your new password.');
    expect(capturedEmail.body).toContain('Secure reset link:');

    const token = await parseResetTokenFromCapture(capturePath);

    await request(app)
      .post(`/api/auth/reset-password/${token}`)
      .send({ password: 'NewStrong123!' })
      .expect(200);

    await request(app)
      .post('/api/auth/login')
      .send({
        email: 'owner@example.com',
        password: 'NewStrong123!',
      })
      .expect(200);
  });

  it('does not leak whether email exists', async () => {
    const app = await createTestApp();

    const knownEmailResponse = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'owner@example.com' })
      .expect(202);

    const unknownEmailResponse = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'unknown@example.com' })
      .expect(202);

    expect(knownEmailResponse.body.message).toBe(unknownEmailResponse.body.message);
  });

  it('rejects invalid or expired reset tokens with a clear error', async () => {
    const app = await createTestApp();

    const invalidTokenResponse = await request(app)
      .post('/api/auth/reset-password/nonexistenttoken1234567890')
      .send({ password: 'NewStrong123!' })
      .expect(400);

    expect(invalidTokenResponse.body.code).toBe('INVALID_OR_EXPIRED_RESET_TOKEN');
    expect(invalidTokenResponse.body.message).toContain('invalid or has expired');

    const expiredToken = 'expired-token-12345678901234567890';
    await seedStore(tempRoot, {
      ...structuredClone(baseStore),
      users: [
        {
          id: 'owner-1',
          email: 'owner@example.com',
          name: 'Owner User',
          companyName: 'Owner Co',
          plan: 'professional',
          createdAt: new Date().toISOString(),
          passwordHash: hashPassword('StrongPass123!'),
          emailVerified: true,
          resetPasswordTokenHash: hashResetToken(expiredToken),
          resetPasswordTokenExpiresAt: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    });

    const expiredTokenResponse = await request(app)
      .post(`/api/auth/reset-password/${expiredToken}`)
      .send({ password: 'NewStrong123!' })
      .expect(400);

    expect(expiredTokenResponse.body.code).toBe('INVALID_OR_EXPIRED_RESET_TOKEN');
  });

  it('enforces password strength when resetting password', async () => {
    const app = await createTestApp();

    await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'owner@example.com' })
      .expect(202);

    const token = await parseResetTokenFromCapture(capturePath);

    const weakPasswordResponse = await request(app)
      .post(`/api/auth/reset-password/${token}`)
      .send({ password: 'weakpass' })
      .expect(400);

    expect(weakPasswordResponse.body.error).toBe('Validation failed.');
    expect(weakPasswordResponse.body.message).toEqual(
      expect.arrayContaining([
        'Password must contain at least one uppercase letter.',
        'Password must contain at least one number.',
        'Password must contain at least one special character.',
      ]),
    );
  });
});
