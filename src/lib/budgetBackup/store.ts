import { openDB, type IDBPDatabase } from 'idb';
import { decryptValue, encryptValue, isSecureStorageReady } from '@/lib/secureStorage';
import type { PublishJob, RelayAck } from '@/lib/budgetBackup/rules';

const DB_NAME = 'sat-sorter-budget-sync';
const DB_VERSION = 1;

export interface SyncRecord {
  pubkey: string;
  key: string;
  payload: unknown;
  payloadHash: string;
  savedAt: number;
  updatedAt?: number;
  confirmedEventId?: string;
  confirmedAt?: number;
  confirmedHash?: string;
  relayVerifiedHash?: string;
  relayVerifiedAt?: number;
  lastAcks?: RelayAck[];
  lastError?: string;
  /** Legacy event to delete with NIP-09 after the opaque copy is confirmed. */
  legacyEventId?: string;
}

export interface SyncMeta {
  pubkey: string;
  reconciled: boolean;
  lastAcks?: RelayAck[];
  lastAckAt?: number;
  missingMonths?: string[];
  /** Device-encrypted HMAC key for opaque d-tags. Never a plaintext secret. */
  tagKeySeal?: string;
  /** The encrypted key has been accepted by a relay for other devices. */
  wrapPublished?: boolean;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function recordKey(pubkey: string, key: string): string {
  return `${pubkey}:${key}`;
}

const SEAL_PREFIX = 'enc:v1:';

/**
 * Same device-key ciphertext as the budget in localStorage.
 * A result that is not sealed is never written.
 */
export function sealPayload(payload: unknown): string {
  if (!isSecureStorageReady()) {
    throw new Error('Device encryption is not ready');
  }
  const sealed = encryptValue(JSON.stringify(payload));
  if (!sealed.startsWith(SEAL_PREFIX)) {
    throw new Error('Refusing to store a budget without encryption');
  }
  return sealed;
}

export function openPayload(stored: unknown): unknown | undefined {
  if (typeof stored !== 'string' || !stored.startsWith(SEAL_PREFIX)) return undefined;
  const json = decryptValue(stored);
  if (!json || json === stored || json.startsWith(SEAL_PREFIX)) return undefined;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return undefined;
  }
}

async function database(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('records')) db.createObjectStore('records');
        if (!db.objectStoreNames.contains('jobs')) db.createObjectStore('jobs');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      },
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function loadSyncDb(pubkey: string): Promise<{
  records: SyncRecord[];
  jobs: PublishJob[];
  meta: SyncMeta;
}> {
  const db = await database();
  const [stored, jobs, meta] = await Promise.all([
    db.getAll('records') as Promise<Array<SyncRecord & { payload: unknown }>>,
    db.getAll('jobs') as Promise<PublishJob[]>,
    db.get('meta', pubkey) as Promise<SyncMeta | undefined>,
  ]);
  const records: SyncRecord[] = [];
  for (const record of stored) {
    if (!record || record.pubkey !== pubkey) continue;
    const payload = openPayload(record.payload);
    if (payload === undefined) {
      // Drop a plaintext row from an older build of this queue. Do not use it.
      await db.delete('records', recordKey(record.pubkey, record.key));
      continue;
    }
    records.push({ ...record, payload });
  }
  return {
    records,
    jobs: jobs.filter((job) => job?.pubkey === pubkey),
    meta: meta ?? { pubkey, reconciled: false },
  };
}

export async function saveSyncRecord(record: SyncRecord): Promise<void> {
  const db = await database();
  const sealed = sealPayload(record.payload);
  const stored = { ...record, payload: sealed };
  if (!sealed.startsWith(SEAL_PREFIX) || JSON.stringify(stored).includes(JSON.stringify(record.payload))) {
    throw new Error('Refusing to store a budget without encryption');
  }
  await db.put('records', stored, recordKey(record.pubkey, record.key));
}

export async function saveSyncJob(job: PublishJob): Promise<void> {
  const db = await database();
  await db.put('jobs', job, job.id);
}

export async function saveSyncMeta(meta: SyncMeta): Promise<void> {
  const db = await database();
  await db.put('meta', meta, meta.pubkey);
}
