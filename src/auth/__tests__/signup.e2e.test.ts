import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const originalCwd = process.cwd();

type AppFactory = () => import('express').Express;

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

describe('POST /auth/signup (e2e)', () => {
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
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'junoapi-signup-'));
    await seedStore(tempRoot, structuredClone(baseStore));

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

  it('creates account, hashes password, and returns JWT', async () => {
    const app = await createTestApp();

    const response = await request(app)
      .post('/api/auth/signup')
      .send({
        email: 'new@example.com',
        password: 'StrongPass123!',
        name: 'New User',
        companyName: 'New Co',
        plan: 'starter',
      })
      .expect(201);

    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.user.email).toBe('new@example.com');

    const meResponse = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${response.body.token}`)
      .expect(200);

    expect(meResponse.body.email).toBe('new@example.com');

    const persistedRaw = await readFile(path.join(tempRoot, 'data', 'store.json'), 'utf-8');
    const persisted = JSON.parse(persistedRaw) as typeof baseStore;
    const createdUser = persisted.users.find((user) => user.email === 'new@example.com');

    expect(createdUser).toBeDefined();
    expect(createdUser?.passwordHash).not.toBe('StrongPass123!');
    expect(createdUser?.passwordHash).toContain(':');
  });

  it('rejects duplicate email with clear message', async () => {
    await seedStore(tempRoot, {
      ...structuredClone(baseStore),
      users: [
        {
          id: 'existing-1',
          email: 'existing@example.com',
          name: 'Existing User',
          companyName: 'Existing Co',
          plan: 'starter',
          createdAt: new Date().toISOString(),
          passwordHash: 'salt:hash',
          emailVerified: false,
        },
      ],
    });

    const app = await createTestApp();

    const response = await request(app)
      .post('/api/auth/signup')
      .send({
        email: 'existing@example.com',
        password: 'StrongPass123!',
        name: 'Another User',
        companyName: 'Another Co',
      })
      .expect(409);

    expect(response.body.message).toBe('Email already in use.');
    expect(response.body.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('rejects weak passwords with validation messages', async () => {
    const app = await createTestApp();

    const response = await request(app)
      .post('/api/auth/signup')
      .send({
        email: 'weak@example.com',
        password: 'weakpass',
        name: 'Weak User',
        companyName: 'Weak Co',
      })
      .expect(400);

    expect(response.body.error).toBe('Validation failed.');
    expect(response.body.message).toEqual(
      expect.arrayContaining([
        'Password must contain at least one uppercase letter.',
        'Password must contain at least one number.',
        'Password must contain at least one special character.',
      ]),
    );
  });

  it('supports signup when API_BASE_PATH is root', async () => {
    const app = await createTestApp({ API_BASE_PATH: '/' });

    const response = await request(app)
      .post('/auth/signup')
      .send({
        email: 'rootpath@example.com',
        password: 'StrongPass123!',
        name: 'Root Path User',
        companyName: 'Root Co',
      })
      .expect(201);

    expect(response.body.user.email).toBe('rootpath@example.com');
    expect(response.body.token).toEqual(expect.any(String));
  });

  it('rejects disposable email domains during signup', async () => {
    const app = await createTestApp();

    const response = await request(app)
      .post('/api/auth/signup')
      .send({
        email: 'bot@mailinator.com',
        password: 'StrongPass123!',
        name: 'Bot User',
        companyName: 'Bot Co',
      })
      .expect(400);

    expect(response.body.code).toBe('INVALID_EMAIL_ADDRESS');
    expect(response.body.message).toBe('Disposable email domains are not allowed.');
  });
});
