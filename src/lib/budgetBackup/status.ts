import type { SyncState } from '@/lib/budgetBackup/rules';
import type { RelayAck } from '@/lib/budgetBackup/rules';

export interface MonthBackupStatus {
  month: string;
  state: 'synced' | 'pending' | 'error';
  confirmedAt?: number;
  detail: string;
}

export interface BackupSnapshot {
  state: SyncState;
  text: string;
  online: boolean;
  canSync: boolean;
  loggedIn: boolean;
  pending: number;
  lastConfirmedAt: number | null;
  months: MonthBackupStatus[];
  relayResults: RelayAck[];
  missingMonths: string[];
  progress: { label: string; done: number; total: number } | null;
  lastError: string | null;
}

const INITIAL: BackupSnapshot = {
  state: 'offline',
  text: 'Offline',
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  canSync: false,
  loggedIn: false,
  pending: 0,
  lastConfirmedAt: null,
  months: [],
  relayResults: [],
  missingMonths: [],
  progress: null,
  lastError: null,
};

let snapshot: BackupSnapshot = INITIAL;
const listeners = new Set<() => void>();

export function getBackupSnapshot(): BackupSnapshot {
  return snapshot;
}

export function setBackupSnapshot(next: BackupSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

export function patchBackupSnapshot(patch: Partial<BackupSnapshot>): void {
  setBackupSnapshot({ ...snapshot, ...patch });
}

export function subscribeBackup(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
