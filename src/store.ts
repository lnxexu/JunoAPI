import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DataStore, StoredUser } from './types.js';

const STORE_FILE_PATH = path.resolve(process.cwd(), 'data', 'store.json');
const LEGACY_PASSWORD_PLACEHOLDER = 'legacy-user-password-not-set';

let writeQueue: Promise<void> = Promise.resolve();

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null;
};

const buildDefaultStore = (): DataStore => ({
  users: [
    {
      id: '1',
      email: 'john@business.com',
      name: 'John Doe',
      companyName: 'My Business LLC',
      plan: 'professional',
      createdAt: '2026-01-15',
      passwordHash: LEGACY_PASSWORD_PLACEHOLDER,
      emailVerified: true,
    },
  ],
  conversations: [],
  messages: {},
  leads: [],
  knowledgeBase: [],
  integrations: [],
  settings: { aiEnabled: true },
});

const toStoredUsers = (rawStore: Record<string, unknown>): StoredUser[] => {
  if (Array.isArray(rawStore.users)) {
    return rawStore.users
      .filter(isRecord)
      .map((user): StoredUser => ({
        id: typeof user.id === 'string' ? user.id : randomUUID(),
        email: typeof user.email === 'string' ? user.email : '',
        name: typeof user.name === 'string' ? user.name : '',
        companyName: typeof user.companyName === 'string' ? user.companyName : '',
        plan: user.plan === 'starter' || user.plan === 'professional' || user.plan === 'enterprise'
          ? (user.plan as StoredUser['plan'])
          : 'starter',
        createdAt: typeof user.createdAt === 'string' ? user.createdAt : new Date().toISOString(),
        passwordHash: typeof user.passwordHash === 'string' ? user.passwordHash : LEGACY_PASSWORD_PLACEHOLDER,
        emailVerified: user.emailVerified !== false,
        resetPasswordTokenHash: typeof user.resetPasswordTokenHash === 'string' ? user.resetPasswordTokenHash : undefined,
        resetPasswordTokenExpiresAt: typeof user.resetPasswordTokenExpiresAt === 'string'
          ? user.resetPasswordTokenExpiresAt
          : undefined,
      }))
      .filter((user) => user.email.length > 0);
  }

  const legacyUser = rawStore.user;
  if (isRecord(legacyUser) && typeof legacyUser.email === 'string') {
    return [
      {
        id: typeof legacyUser.id === 'string' ? legacyUser.id : randomUUID(),
        email: legacyUser.email,
        name: typeof legacyUser.name === 'string' ? legacyUser.name : '',
        companyName: typeof legacyUser.companyName === 'string' ? legacyUser.companyName : '',
        plan: legacyUser.plan === 'starter' || legacyUser.plan === 'professional' || legacyUser.plan === 'enterprise'
          ? legacyUser.plan
          : 'starter',
        createdAt: typeof legacyUser.createdAt === 'string' ? legacyUser.createdAt : new Date().toISOString(),
        passwordHash: LEGACY_PASSWORD_PLACEHOLDER,
        emailVerified: true,
      },
    ];
  }

  return [];
};

const normalizeStore = (rawStore: unknown): DataStore => {
  if (!isRecord(rawStore)) {
    return buildDefaultStore();
  }

  const users = toStoredUsers(rawStore);
  const fallbackStore = buildDefaultStore();

  return {
    users: users.length > 0 ? users : fallbackStore.users,
    conversations: Array.isArray(rawStore.conversations)
      ? (rawStore.conversations as DataStore['conversations'])
      : [],
    messages: isRecord(rawStore.messages)
      ? (rawStore.messages as DataStore['messages'])
      : {},
    leads: Array.isArray(rawStore.leads) ? (rawStore.leads as DataStore['leads']) : [],
    knowledgeBase: Array.isArray(rawStore.knowledgeBase)
      ? (rawStore.knowledgeBase as DataStore['knowledgeBase'])
      : [],
    integrations: Array.isArray(rawStore.integrations)
      ? (rawStore.integrations as DataStore['integrations'])
      : [],
    settings: isRecord(rawStore.settings) && typeof rawStore.settings.aiEnabled === 'boolean'
      ? { aiEnabled: rawStore.settings.aiEnabled }
      : { aiEnabled: true },
  };
};

const ensureStoreFile = async () => {
  try {
    await access(STORE_FILE_PATH);
  } catch {
    await mkdir(path.dirname(STORE_FILE_PATH), { recursive: true });
    const initialStore = buildDefaultStore();
    await writeFile(STORE_FILE_PATH, JSON.stringify(initialStore, null, 2), 'utf-8');
  }
};

const readStore = async (): Promise<DataStore> => {
  await ensureStoreFile();
  const raw = await readFile(STORE_FILE_PATH, 'utf-8');
  return normalizeStore(JSON.parse(raw));
};

const writeStore = async (store: DataStore) => {
  await writeFile(STORE_FILE_PATH, JSON.stringify(store, null, 2), 'utf-8');
};

export const withStore = async <T>(reader: (store: DataStore) => Promise<T> | T): Promise<T> => {
  const store = await readStore();
  return reader(store);
};

export const mutateStore = async <T>(mutator: (store: DataStore) => Promise<T> | T): Promise<T> => {
  let result: T | undefined;
  let operationError: unknown;

  writeQueue = writeQueue.then(async () => {
    const store = await readStore();

    try {
      result = await mutator(store);
      await writeStore(store);
    } catch (error) {
      operationError = error;
    }
  });

  await writeQueue;

  if (operationError !== undefined) {
    throw operationError;
  }

  return result as T;
};

export const nextNumericId = (collection: Array<{ id: number }>) => {
  return collection.reduce((maxId, item) => Math.max(maxId, item.id), 0) + 1;
};
