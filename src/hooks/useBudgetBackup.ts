import { useCallback } from 'react';
import { useSyncExternalStore } from 'react';
import { useAppContext } from '@/hooks/useAppContext';
import { useBudgetContext } from '@/contexts/BudgetContext';
import { getBackupSnapshot, subscribeBackup } from '@/lib/budgetBackup/status';
import { getBackupSession, waitForBackupSession } from '@/lib/budgetBackup/session';
import {
  backupEverything,
  clearProgress,
  commitBudget,
  flushQueue,
  noteMissingMonths,
  relayPlan,
  rememberProgress,
  restorePersonalBudget,
} from '@/lib/budgetBackup/sync';
import { mergeRestoredBudget } from '@/lib/budgetBackup/rules';
import { obtainTagKey } from '@/lib/budgetBackup/tagKey';
import type { BudgetState } from '@/lib/budgetTypes';

export function useBudgetBackup() {
  const snapshot = useSyncExternalStore(subscribeBackup, getBackupSnapshot, getBackupSnapshot);
  const { config } = useAppContext();
  const { state, setState } = useBudgetContext();

  const session = useCallback(async () => {
    return getBackupSession() ?? waitForBackupSession(2500);
  }, []);

  const backupNow = useCallback(async () => {
    const current = await session();
    if (!current) return false;
    const result = await backupEverything(current, config.relayMetadata.relays, state);
    if (!navigator.onLine) return false;
    if (result.failed > 0) return false;
    return result.confirmed > 0 || getBackupSnapshot().state === 'synced';
  }, [session, config.relayMetadata.relays, state]);

  const restoreNow = useCallback(async (): Promise<{ applied: string[]; missing: string[] } | null> => {
    const current = await session();
    if (!current?.signer.nip44) return null;
    const relays = relayPlan(config.relayMetadata.relays).restore;
    try {
      const tagKey = await obtainTagKey(current.pubkey, current.signer, relays);
      const restored = await restorePersonalBudget({
        pubkey: current.pubkey,
        decrypt: (ciphertext) => current.signer.nip44.decrypt(current.pubkey, ciphertext),
        relays,
        tagKey,
        localKeys: state.budgets.map((month) => month.month),
        onProgress: rememberProgress,
      });
      const merged = mergeRestoredBudget(state, restored);
      setState(merged.state);
      await noteMissingMonths(current.pubkey, restored.missingMonths);
      return { applied: merged.applied, missing: restored.missingMonths };
    } finally {
      clearProgress();
    }
  }, [session, config.relayMetadata.relays, state, setState]);

  const publishState = useCallback(async (next: BudgetState, keys?: string[]) => {
    const current = await session();
    if (!current) return false;
    await commitBudget(current.pubkey, next, {
      force: true,
      onlyKeys: keys,
    });
    if (!navigator.onLine) return false;
    const result = await flushQueue(current, config.relayMetadata.relays);
    return result.failed === 0;
  }, [session, config.relayMetadata.relays]);

  return { snapshot, backupNow, restoreNow, publishState };
}
