import { useCallback, useState } from 'react';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppContext } from '@/hooks/useAppContext';
import { getBackupSession, waitForBackupSession } from '@/lib/budgetBackup/session';
import { MANIFEST_KEY } from '@/lib/budgetBackup/protocol';
import { obtainTagKey } from '@/lib/budgetBackup/tagKey';
import {
  clearProgress,
  commitBudget,
  flushQueue,
  relayPlan,
  rememberProgress,
  restorePersonalBudget,
} from '@/lib/budgetBackup/sync';
import { mergeRestoredBudget } from '@/lib/budgetBackup/rules';
import { useBudgetContext } from '@/contexts/BudgetContext';
import type { BudgetState, MonthlyBudget } from '@/lib/budgetTypes';

interface SyncStatus {
  lastSynced: number | null;
  isSyncing: boolean;
  error: string | null;
}

/**
 * Compatibility wrapper. Saves go through the durable queue. A month is not
 * reported as synced until a private relay, or two public relays, accept it.
 */
export function useBudgetSync() {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const { state } = useBudgetContext();
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    lastSynced: null,
    isSyncing: false,
    error: null,
  });

  const session = useCallback(async () => {
    return getBackupSession() ?? await waitForBackupSession(2500);
  }, []);

  const uploadBudget = useCallback(async (
    budgetState: BudgetState,
    options: { allowEmpty?: boolean; skipRemoteCheck?: boolean; onlyMonths?: MonthlyBudget[] } = {},
  ): Promise<boolean> => {
    const current = await session();
    if (!current) {
      setSyncStatus((prev) => ({ ...prev, error: 'Not logged in or signer unavailable' }));
      return false;
    }

    const months = budgetState.budgets || [];
    if (!options.allowEmpty && months.length === 0) {
      setSyncStatus((prev) => ({
        ...prev,
        error: 'Refusing to upload an empty budget — this would wipe your saved data on other devices.',
      }));
      return false;
    }

    const onlyKeys = options.onlyMonths && options.onlyMonths.length > 0
      ? [...options.onlyMonths.map((month) => month.month), MANIFEST_KEY]
      : undefined;

    setSyncStatus((prev) => ({ ...prev, isSyncing: true, error: null }));
    try {
      await commitBudget(current.pubkey, budgetState, { onlyKeys, force: !onlyKeys });
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setSyncStatus({ lastSynced: null, isSyncing: false, error: 'Offline. The save is queued on this device.' });
        return false;
      }
      const result = await flushQueue(current, config.relayMetadata.relays);
      if (result.failed > 0) {
        setSyncStatus({ lastSynced: null, isSyncing: false, error: 'Not enough relays confirmed the save. It will retry.' });
        return false;
      }
      const now = Math.floor(Date.now() / 1000);
      setSyncStatus({ lastSynced: now, isSyncing: false, error: null });
      return true;
    } catch (error) {
      setSyncStatus({
        lastSynced: null,
        isSyncing: false,
        error: error instanceof Error ? error.message : 'Failed to sync',
      });
      return false;
    }
  }, [session, config.relayMetadata.relays]);

  const downloadBudget = useCallback(async (): Promise<BudgetState | null> => {
    const current = await session();
    if (!current?.signer.nip44) return null;
    setSyncStatus((prev) => ({ ...prev, isSyncing: true, error: null }));
    try {
      const tagKey = await obtainTagKey(
        current.pubkey,
        current.signer,
        relayPlan(config.relayMetadata.relays).restore,
      );
      const restored = await restorePersonalBudget({
        pubkey: current.pubkey,
        decrypt: (ciphertext) => current.signer.nip44.decrypt(current.pubkey, ciphertext),
        relays: relayPlan(config.relayMetadata.relays).restore,
        tagKey,
        localKeys: state.budgets.map((month) => month.month),
        onProgress: rememberProgress,
      });
      const merged = mergeRestoredBudget(state, restored);
      setSyncStatus({
        lastSynced: restored.manifestCreatedAt ?? null,
        isSyncing: false,
        error: restored.missingMonths.length
          ? `Missing ${restored.missingMonths.join(', ')}`
          : null,
      });
      return merged.state;
    } catch (error) {
      setSyncStatus({
        lastSynced: null,
        isSyncing: false,
        error: error instanceof Error ? error.message : 'Failed to download',
      });
      return null;
    } finally {
      clearProgress();
    }
  }, [session, config.relayMetadata.relays, state]);

  return {
    remoteBudget: null as BudgetState | null,
    remoteTimestamp: null as number | null,
    isLoadingRemote: false,
    uploadBudget,
    downloadBudget,
    syncStatus,
    canSync: !!user?.pubkey && !!user?.signer?.nip44,
  };
}
