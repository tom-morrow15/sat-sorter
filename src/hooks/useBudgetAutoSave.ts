import { useSyncExternalStore } from 'react';
import { getBackupSnapshot, subscribeBackup } from '@/lib/budgetBackup/status';
import type { SyncState } from '@/lib/budgetBackup/rules';

/**
 * Read-only view of the backup worker. Publishing lives in BudgetBackupWorker
 * so the bottom bar and the sidebar cannot each start their own upload.
 */
export function useBudgetAutoSave(): {
  status: SyncState;
  label: string;
  canAutoSave: boolean;
  pending: number;
} {
  const snapshot = useSyncExternalStore(subscribeBackup, getBackupSnapshot, getBackupSnapshot);
  return {
    status: snapshot.state,
    label: snapshot.text,
    canAutoSave: snapshot.loggedIn && snapshot.canSync,
    pending: snapshot.pending,
  };
}
