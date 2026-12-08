import type { NostrEvent } from '@nostrify/nostrify';

export interface BackupSigner {
  nip44: {
    encrypt(pubkey: string, plaintext: string): Promise<string>;
    decrypt(pubkey: string, ciphertext: string): Promise<string>;
  };
  signEvent(event: {
    kind: number;
    created_at: number;
    tags: string[][];
    content: string;
  }): Promise<NostrEvent>;
}

export interface BackupSession {
  pubkey: string;
  signer: BackupSigner;
}

let session: BackupSession | null = null;
const sessionWaiters = new Set<() => void>();

let restoreFinished = false;
const restoreWaiters = new Set<() => void>();

export function setBackupSession(next: BackupSession | null): void {
  session = next;
  if (next) {
    for (const wake of sessionWaiters) wake();
    sessionWaiters.clear();
  }
}

export function getBackupSession(): BackupSession | null {
  return session;
}

export function waitForBackupSession(timeoutMs: number): Promise<BackupSession | null> {
  if (session) return Promise.resolve(session);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sessionWaiters.delete(wake);
      resolve(session);
    }, timeoutMs);
    const wake = () => {
      clearTimeout(timer);
      resolve(session);
    };
    sessionWaiters.add(wake);
  });
}

/** NostrSync resolves this after the login restore attempt, success or not. */
export function markRestoreFinished(): void {
  restoreFinished = true;
  for (const wake of restoreWaiters) wake();
  restoreWaiters.clear();
}

export function resetRestoreGate(): void {
  restoreFinished = false;
}

export function waitForRestore(timeoutMs: number): Promise<void> {
  if (restoreFinished) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      restoreWaiters.delete(done);
      resolve();
    }, timeoutMs);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    restoreWaiters.add(done);
  });
}
