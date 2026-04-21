import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DataStore } from './types.js';

const STORE_FILE_PATH = path.resolve(process.cwd(), 'data', 'store.json');

let writeQueue: Promise<void> = Promise.resolve();

const ensureStoreFile = async () => {
  try {
    await access(STORE_FILE_PATH);
  } catch {
    await mkdir(path.dirname(STORE_FILE_PATH), { recursive: true });
    const initialStore: DataStore = {
      user: {
        id: '1',
        email: 'john@business.com',
        name: 'John Doe',
        companyName: 'My Business LLC',
        plan: 'professional',
        createdAt: '2026-01-15',
      },
      conversations: [],
      messages: {},
      leads: [],
      knowledgeBase: [],
      integrations: [],
      settings: { aiEnabled: true },
    };
    await writeFile(STORE_FILE_PATH, JSON.stringify(initialStore, null, 2), 'utf-8');
  }
};

const readStore = async (): Promise<DataStore> => {
  await ensureStoreFile();
  const raw = await readFile(STORE_FILE_PATH, 'utf-8');
  return JSON.parse(raw) as DataStore;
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
