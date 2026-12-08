import { useEffect, useRef, useMemo } from 'react';
import { useNostr } from '@nostrify/react';
import { useNostrLogin } from '@nostrify/react/login';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppContext } from '@/hooks/useAppContext';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { createEncryptedSerializer, decryptValue } from '@/lib/secureStorage';
import { SAFE_DEFAULT_BUDGET_STATE } from '@/lib/budgetTypes';
import type { BudgetState } from '@/lib/budgetTypes';
import type { WealthTrackerState } from '@/lib/wealthTypes';
import { mergeWealthStates } from '@/lib/wealthTypes';
import { useToast } from '@/hooks/useToast';
import { mergeRestoredBudget } from '@/lib/budgetBackup/rules';
import { isLoopbackRelayUrl } from '@/lib/relayUrl';
import { markRestoreFinished, resetRestoreGate } from '@/lib/budgetBackup/session';
import { obtainTagKey, rememberLoginSecret } from '@/lib/budgetBackup/tagKey';
import {
  noteMissingMonths,
  relayPlan,
  rememberProgress,
  clearProgress,
  restorePersonalBudget,
  seedFromRestore,
} from '@/lib/budgetBackup/sync';

// Wealth tracker — same NIP-78 kind, different d-tag so the two datasets
// live side-by-side as separate addressable events.
const WEALTH_APP_IDENTIFIER = 'sat-sorter/wealth-data';
const WEALTH_KIND = 30078;
const WEALTH_STORAGE_KEY = 'sat-sorter-wealth-tracker';

const EMPTY_WEALTH_STATE: WealthTrackerState = {
  watchedAddresses: [],
  balanceHistory: [],
};

/**
 * NostrSync - Syncs user's Nostr data on login
 *
 * This component runs globally to sync various Nostr data when the user logs in.
 * Currently syncs:
 * - NIP-65 relay list (kind 10002)
 * - Budget data (kind 30078) - downloads from Nostr on login and merges with
 *   any local data so we never lose information.
 *
 * Budget saving is explicit (user clicks "Save to Nostr" button). After a
 * successful download we prime the Save button's "last saved" tracker so the
 * user doesn't see spurious unsaved-change indicators (which could lead them
 * to re-upload and overwrite data on another device).
 */
export function NostrSync() {
  const { nostr } = useNostr();
  const { logins } = useNostrLogin();
  const { user } = useCurrentUser();
  const { config, updateConfig } = useAppContext();
  const { toast } = useToast();

  // Access local budget state — use the same safe default as the main provider
  // so we never get a partial object that is missing accessibleBudgets etc.
  // Use encrypted serializer to match BudgetProvider's storage format.
  const budgetSerializer = useMemo(() => createEncryptedSerializer<BudgetState>(), []);
  const [localBudget, setLocalBudget] = useLocalStorage<BudgetState>('sat-sorter-budget', SAFE_DEFAULT_BUDGET_STATE, budgetSerializer);

  // Access local wealth tracker state (same storage key as useWealthTracker).
  const wealthSerializer = useMemo(() => createEncryptedSerializer<WealthTrackerState>(), []);
  const [, setLocalWealth] = useLocalStorage<WealthTrackerState>(
    WEALTH_STORAGE_KEY,
    EMPTY_WEALTH_STATE,
    wealthSerializer,
  );

  // Track which pubkeys we've already attempted to sync for in this session
  // so we don't re-download on every re-render / re-login.
  const syncedPubkeys = useRef<Set<string>>(new Set());
  const syncedWealthPubkeys = useRef<Set<string>>(new Set());

  // Sync relays from Nostr (existing functionality)
  useEffect(() => {
    if (!user) return;

    const syncRelaysFromNostr = async () => {
      try {
        const events = await nostr.query(
          [{ kinds: [10002], authors: [user.pubkey], limit: 1 }],
          { signal: AbortSignal.timeout(5000) }
        );

        if (events.length > 0) {
          const event = events[0];

          // Only update if the event is newer than our stored data
          if (event.created_at > config.relayMetadata.updatedAt) {
            const fetchedRelays = event.tags
              .filter(([name]) => name === 'r')
              .map(([_, url, marker]) => ({
                url,
                read: !marker || marker === 'read',
                write: !marker || marker === 'write',
              }));

            if (fetchedRelays.length > 0) {
              console.log('Syncing relay list from Nostr:', fetchedRelays);
              updateConfig((current) => {
                // Merge instead of overwrite: private relays (e.g. self-hosted
                // relays that are never published in NIP-65) must survive every
                // sync, and locally-added relays not yet in the published list
                // are preserved too.
                const fetchedUrls = new Set(fetchedRelays.map(r => r.url));
                const preserved = (current.relayMetadata?.relays ?? []).filter(
                  r => r.private || isLoopbackRelayUrl(r.url) || !fetchedUrls.has(r.url)
                );
                return {
                  ...current,
                  relayMetadata: {
                    relays: [...fetchedRelays, ...preserved],
                    updatedAt: event.created_at,
                  },
                };
              });
            }
          }
        }
      } catch (error) {
        console.error('Failed to sync relays from Nostr:', error);
      }
    };

    syncRelaysFromNostr();
  }, [user, config.relayMetadata.updatedAt, nostr, updateConfig]);

  // Download budget from Nostr on login (one-time per user session)
  // Merges remote with local so we NEVER accidentally drop data.
  //
  // Supports the new split storage format (manifest + per-month events) and
  // falls back to the legacy single-blob format for existing users.
  useEffect(() => {
    if (!user?.pubkey) return;
    const pubkey = user.pubkey;
    if (syncedPubkeys.current.has(pubkey)) return;

    resetRestoreGate();
    if (!user.signer?.nip44 || !user.signer.signEvent) {
      markRestoreFinished();
      return;
    }
    const nip44 = user.signer.nip44;
    const signEvent = user.signer.signEvent.bind(user.signer);
    syncedPubkeys.current.add(pubkey);

    let isMounted = true;
    const decrypt = nip44.decrypt.bind(nip44);

    const downloadBudgetFromNostr = async () => {
      try {
        console.log('[NostrSync] Checking for saved budget on Nostr...');
        let freshLocal: BudgetState = localBudget;
        try {
          const raw = localStorage.getItem('sat-sorter-budget');
          if (raw) freshLocal = JSON.parse(decryptValue(raw));
        } catch {
          // fall through with the hook value
        }
        rememberLoginSecret(logins.find((login) => login.pubkey === pubkey));
        const tagKey = await obtainTagKey(
          pubkey,
          { nip44, signEvent },
          relayPlan(config.relayMetadata.relays).restore,
        );
        const restored = await restorePersonalBudget({
          pubkey,
          decrypt: (ciphertext) => decrypt(pubkey, ciphertext),
          relays: relayPlan(config.relayMetadata.relays).restore,
          tagKey,
          localKeys: Array.isArray(freshLocal.budgets) ? freshLocal.budgets.map((month) => month.month) : [],
          onProgress: rememberProgress,
        });
        if (!isMounted) return;
        const base: BudgetState = {
          ...SAFE_DEFAULT_BUDGET_STATE,
          ...freshLocal,
          budgets: Array.isArray(freshLocal.budgets) ? freshLocal.budgets : [],
          accessibleBudgets: freshLocal.accessibleBudgets || localBudget.accessibleBudgets || [],
          budgetThread: freshLocal.budgetThread || localBudget.budgetThread,
        };
        const merged = mergeRestoredBudget(base, restored);
        if (merged.applied.length > 0) setLocalBudget(merged.state);
        await seedFromRestore(pubkey, merged.state, restored.reachable ? restored : null);
        await noteMissingMonths(pubkey, restored.missingMonths);

        if (merged.applied.length > 0 && base.budgets.length === 0) {
          toast({
            title: 'Budget restored',
            description: `Restored ${merged.applied.length} month${merged.applied.length === 1 ? '' : 's'} from your relays.`,
          });
        } else if (merged.applied.length > 0) {
          toast({
            title: 'Budget restored',
            description: `${merged.applied.length} newer month${merged.applied.length === 1 ? '' : 's'} came in from your relays.`,
          });
        }
        if (restored.missingMonths.length > 0) {
          toast({
            title: 'Some months did not arrive',
            description: `${restored.missingMonths.join(', ')} ${restored.missingMonths.length === 1 ? 'is' : 'are'} listed in the backup but missing. Open Backup & Sync to retry.`,
          });
        }
      } catch {
        console.error('[NostrSync] Failed to download budget');
        syncedPubkeys.current.delete(pubkey);
        try {
          await seedFromRestore(pubkey, localBudget, null);
        } catch {
          console.warn('[budget-backup] could not queue local months');
        }
      } finally {
        clearProgress();
        markRestoreFinished();
      }
    };

    downloadBudgetFromNostr();

    return () => {
      isMounted = false;
    };
    // localBudget is read once per login. syncedPubkeys stops a second download
    // when the signer identity is stable. A signer that arrives later still runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.pubkey, user?.signer]);

  // Download wealth tracker data from Nostr on login (once per session) and
  // merge it with whatever is in local storage. Same pattern as budget sync.
  useEffect(() => {
    if (!user?.pubkey || !user?.signer?.nip44) return;

    const pubkey = user.pubkey;
    if (syncedWealthPubkeys.current.has(pubkey)) return;
    syncedWealthPubkeys.current.add(pubkey);

    let isMounted = true;

    const downloadWealthFromNostr = async () => {
      try {
        console.log('[NostrSync] Checking for saved wealth tracker on Nostr...');

        const events = await nostr.query(
          [{
            kinds: [WEALTH_KIND],
            authors: [pubkey],
            '#d': [WEALTH_APP_IDENTIFIER],
            limit: 1,
          }],
          { signal: AbortSignal.timeout(10000) }
        );

        if (!isMounted) return;

        if (events.length === 0) {
          console.log('[NostrSync] No saved wealth data found on Nostr');
          return;
        }

        const latestEvent = events.sort((a, b) => b.created_at - a.created_at)[0];

        let decrypted: string;
        try {
          decrypted = await user.signer.nip44!.decrypt(pubkey, latestEvent.content);
        } catch (decryptError) {
          console.error('[NostrSync] Failed to decrypt wealth data:', decryptError);
          return;
        }

        let remoteWealth: WealthTrackerState;
        try {
          const parsed = JSON.parse(decrypted);
          if (
            !parsed ||
            typeof parsed !== 'object' ||
            !Array.isArray(parsed.watchedAddresses)
          ) {
            console.warn('[NostrSync] Unknown remote wealth shape, skipping');
            return;
          }
          remoteWealth = {
            watchedAddresses: parsed.watchedAddresses,
            balanceHistory: Array.isArray(parsed.balanceHistory) ? parsed.balanceHistory : [],
            lastSyncTime: typeof parsed.lastSyncTime === 'number' ? parsed.lastSyncTime : undefined,
          };
        } catch (parseError) {
          console.error('[NostrSync] Failed to parse wealth data:', parseError);
          return;
        }

        if (!isMounted) return;

        if (remoteWealth.watchedAddresses.length === 0) {
          console.log('[NostrSync] Remote wealth data is empty, nothing to sync');
          return;
        }

        // Pull fresh local state directly from localStorage to avoid
        // closure-staleness issues from the initial render.
        // Decrypt using the device key (data is now encrypted at rest).
        let freshLocal: WealthTrackerState = EMPTY_WEALTH_STATE;
        try {
          const raw = localStorage.getItem(WEALTH_STORAGE_KEY);
          if (raw) {
            const decrypted = decryptValue(raw);
            const parsedLocal = JSON.parse(decrypted);
            if (parsedLocal && Array.isArray(parsedLocal.watchedAddresses)) {
              freshLocal = {
                watchedAddresses: parsedLocal.watchedAddresses,
                balanceHistory: Array.isArray(parsedLocal.balanceHistory)
                  ? parsedLocal.balanceHistory
                  : [],
                lastSyncTime:
                  typeof parsedLocal.lastSyncTime === 'number'
                    ? parsedLocal.lastSyncTime
                    : undefined,
              };
            }
          }
        } catch {
          // fall through with empty local state
        }

        const merged = mergeWealthStates(freshLocal, remoteWealth);

        // Sanity check: never drop addresses during merge.
        const maxIncomingAddrs = Math.max(
          freshLocal.watchedAddresses.length,
          remoteWealth.watchedAddresses.length
        );
        if (merged.watchedAddresses.length < maxIncomingAddrs) {
          console.error(
            '[NostrSync] Wealth merge produced fewer addresses than expected, aborting',
            {
              local: freshLocal.watchedAddresses.length,
              remote: remoteWealth.watchedAddresses.length,
              merged: merged.watchedAddresses.length,
            }
          );
          return;
        }

        setLocalWealth(merged);

        console.log('[NostrSync] Wealth data merged from Nostr:', {
          localAddrs: freshLocal.watchedAddresses.length,
          remoteAddrs: remoteWealth.watchedAddresses.length,
          mergedAddrs: merged.watchedAddresses.length,
          mergedSnapshots: merged.balanceHistory.length,
        });

        // Only toast if remote actually restored something the user was missing.
        const restoredAddrs =
          merged.watchedAddresses.length - freshLocal.watchedAddresses.length;
        if (freshLocal.watchedAddresses.length === 0) {
          toast({
            title: 'Wealth data synced',
            description: `Restored ${remoteWealth.watchedAddresses.length} watched address${
              remoteWealth.watchedAddresses.length === 1 ? '' : 'es'
            } from the cloud.`,
          });
        } else if (restoredAddrs > 0) {
          toast({
            title: 'Wealth data synced',
            description: `${restoredAddrs} additional address${
              restoredAddrs === 1 ? '' : 'es'
            } restored from Nostr.`,
          });
        }
      } catch (error) {
        console.error('[NostrSync] Failed to download wealth data:', error);
        syncedWealthPubkeys.current.delete(pubkey);
      }
    };

    downloadWealthFromNostr();

    return () => {
      isMounted = false;
    };
    // Same reasoning as the budget sync effect — run once per user session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.pubkey]);

  return null;
}
