import { useEffect, useRef, useState } from 'react';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppContext } from '@/hooks/useAppContext';
import { useBudgetContext } from '@/contexts/BudgetContext';
import { loadSyncDb } from '@/lib/budgetBackup/store';
import {
  getBackupSession,
  setBackupSession,
  waitForRestore,
} from '@/lib/budgetBackup/session';
import { rememberLoginSecret } from '@/lib/budgetBackup/tagKey';
import { useNostrLogin } from '@nostrify/react/login';
import {
  commitBudget,
  flushQueue,
  refreshSnapshot,
  releaseQueuedJobs,
} from '@/lib/budgetBackup/sync';
import { getBackupSnapshot, patchBackupSnapshot, subscribeBackup } from '@/lib/budgetBackup/status';
import { toast } from '@/hooks/useToast';
import type { Relay } from '@/contexts/AppContext';

/**
 * One publisher for the whole app. The nav bars only read its status, so a
 * save is not enqueued twice and a failed publish stays in IndexedDB.
 */
export function BudgetBackupWorker() {
  const { user } = useCurrentUser();
  const { logins } = useNostrLogin();
  const { config } = useAppContext();
  const { state } = useBudgetContext();
  const [online, setOnline] = useState(() => navigator.onLine);
  const relaysRef = useRef<Relay[]>(config.relayMetadata.relays);
  relaysRef.current = config.relayMetadata.relays;
  const signerRef = useRef(user?.signer);
  signerRef.current = user?.signer;
  const seededPubkey = useRef<string | null>(null);
  const announcedPubkey = useRef<string | null>(null);
  const canSign = Boolean(user?.pubkey && user.signer?.nip44 && user.signer.signEvent);

  useEffect(() => {
    let announced = '';
    return subscribeBackup(() => {
      const snap = getBackupSnapshot();
      if (snap.state === 'synced' || snap.state === 'offline') {
        announced = '';
        return;
      }
      if (snap.state !== 'error' || !snap.lastError || !snap.canSync) return;
      if (snap.lastError === announced) return;
      announced = snap.lastError;
      const notice = toast({
        title: 'Backup needs attention',
        description: snap.lastError,
        variant: 'destructive',
      });
      window.setTimeout(() => notice.dismiss(), 4500);
    });
  }, []);

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    const pubkey = user?.pubkey;
    const signer = signerRef.current;
    if (!pubkey || !signer?.nip44 || !signer.signEvent) {
      setBackupSession(null);
      rememberLoginSecret(undefined);
      announcedPubkey.current = null;
      patchBackupSnapshot({
        state: 'offline',
        text: 'Offline',
        loggedIn: Boolean(pubkey),
        canSync: false,
        online,
        pending: 0,
        months: [],
        lastError: pubkey ? 'This signer cannot encrypt a backup.' : null,
      });
      return;
    }
    rememberLoginSecret(logins.find((login) => login.pubkey === pubkey));
    setBackupSession({
      pubkey,
      signer: {
        nip44: signer.nip44,
        signEvent: (event) => signer.signEvent(event),
      },
    });
    // Do not claim Synced until a restore has compared this phone with the relays.
    // Later online/offline ticks must not wipe a confirmation that already landed.
    if (announcedPubkey.current !== pubkey) {
      announcedPubkey.current = pubkey;
      patchBackupSnapshot({
        loggedIn: true,
        canSync: true,
        online,
        state: online ? 'pending' : 'offline',
        text: online ? '1 pending' : 'Offline',
      });
    }
  }, [user?.pubkey, canSign, online, logins]);

  useEffect(() => {
    const pubkey = user?.pubkey;
    const signer = user?.signer;
    if (!pubkey || !signer?.nip44 || !signer.signEvent) return;

    let cancelled = false;
    const start = async () => {
      await waitForRestore(25_000);
      if (cancelled) return;
      try {
        if (seededPubkey.current !== pubkey) {
          seededPubkey.current = pubkey;
          const loaded = await loadSyncDb(pubkey);
          if (loaded.meta.reconciled) await refreshSnapshot(pubkey, navigator.onLine);
        }
        const session = getBackupSession();
        if (session && navigator.onLine) {
          await flushQueue(session, relaysRef.current);
        }
      } catch {
        console.warn('[budget-backup] worker start failed');
      }
    };

    const timer = setTimeout(() => { void start(); }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [user?.pubkey, user?.signer]);

  useEffect(() => {
    const pubkey = user?.pubkey;
    if (!pubkey || !user?.signer?.nip44 || !user.signer.signEvent) return;

    const timer = setTimeout(() => {
      void (async () => {
        try {
          const loaded = await loadSyncDb(pubkey);
          if (!loaded.meta.reconciled) return;
          await commitBudget(pubkey, state);
          const session = getBackupSession();
          if (session && navigator.onLine) await flushQueue(session, relaysRef.current);
        } catch {
          console.warn('[budget-backup] commit failed');
        }
      })();
    }, 1500);

    return () => clearTimeout(timer);
  }, [state, user?.pubkey, user?.signer]);

  useEffect(() => {
    const pubkey = user?.pubkey;
    if (!pubkey || !canSign) return;
    if (!online) {
      void refreshSnapshot(pubkey, false).catch(() => undefined);
      return;
    }

    void releaseQueuedJobs(pubkey).then(() => {
      const session = getBackupSession();
      if (session) return flushQueue(session, relaysRef.current);
      return undefined;
    }).catch(() => {
      console.warn('[budget-backup] online retry failed');
    });

    const interval = setInterval(() => {
      const session = getBackupSession();
      if (session && navigator.onLine) {
        void flushQueue(session, relaysRef.current).catch(() => {
          console.warn('[budget-backup] retry failed');
        });
      }
    }, 4_000);

    return () => clearInterval(interval);
  }, [online, user?.pubkey, canSign]);

  return null;
}
