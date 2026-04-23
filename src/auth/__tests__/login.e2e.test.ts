import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { randomBytes, scryptSync } from 'node:crypto';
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

describe('POST /auth/login (e2e)', () => {
  let tempRoot = '';
  const originalEnv = {
    API_BASE_PATH: process.env.API_BASE_PATH,
    API_BEARER_TOKEN: process.env.API_BEARER_TOKEN,
    EMAIL_MX_LOOKUP_ENABLED: process.env.EMAIL_MX_LOOKUP_ENABLED,
    REQUIRE_HTTPS: process.env.REQUIRE_HTTPS,
  };

  const createTestApp = async (overrides: Partial<Record<string, string | undefined>> = {}) => {
    process.env.API_BASE_PATH = '/api';
    process.env.API_BEARER_TOKEN = '';
    process.env.EMAIL_MX_LOOKUP_ENABLED = 'false';
    process.env.REQUIRE_HTTPS = 'false';

    Object.entries(overrides).forEach(([key, value]) => {
      if (value === undefined) {
        delete process.env[key];
        return;
      }

      process.env[key] = value;
    });

    vi.resetModules();
    const module = await import('../../index.js');
    const createApp = module.createApp as AppFactory;
    return createApp();
  };

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'junoapi-login-'));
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
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('logs in with valid credentials and returns JWT', async () => {
    const app = await createTestApp();

    const response = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'owner@example.com',
        password: 'StrongPass123!',
      })
      .expect(200);

    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.user.email).toBe('owner@example.com');

    await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${response.body.token}`)
      .expect(200);
  });

  it('rejects invalid credentials with clear message', async () => {
    const app = await createTestApp();

    const response = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'owner@example.com',
        password: 'WrongPass123!',
      })
      .expect(401);

    expect(response.body.message).toBe('Invalid email or password.');
    expect(response.body.code).toBe('INVALID_CREDENTIALS');
  });
});
