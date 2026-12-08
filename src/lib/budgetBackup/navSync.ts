import type { SyncState } from '@/lib/budgetBackup/rules';

export interface NavSyncPresentation {
  state: SyncState;
  label: string;
  spinning: boolean;
  /** 0 to 1 while a counted sync is on screen. Null when the icon is idle. */
  fraction: number | null;
}

export function partnerTransferCounts(thread: {
  status?: string;
  role?: string;
  expectedMonths?: number;
  sentMonths?: number;
  receivedMonths?: number;
} | null | undefined): { done: number; total: number } | null {
  if (!thread || thread.status === 'left' || thread.status === 'revoked' || thread.status === 'none') return null;
  const total = thread.expectedMonths || 0;
  const done = thread.role === 'partner' ? (thread.receivedMonths || 0) : (thread.sentMonths || 0);
  const sending = thread.role !== 'partner' && thread.status === 'accepted' && total > 0 && done < total;
  const receiving = thread.role === 'partner' && total > 0 && done < total;
  if (!sending && !receiving) return null;
  return { done, total };
}

/**
 * The nav cloud shows a counted sync while months are moving, and the quiet
 * status (Synced, N pending, Offline, Error) the rest of the time.
 * An in-progress personal backup wins over a partner transfer.
 */
export function presentNavSync(input: {
  state: SyncState;
  text: string;
  progress: { done: number; total: number } | null;
  partner: { done: number; total: number } | null;
}): NavSyncPresentation {
  const active = input.progress && input.progress.total > 0
    ? input.progress
    : input.partner && input.partner.total > 0
      ? input.partner
      : null;
  if (!active) {
    return { state: input.state, label: input.text, spinning: false, fraction: null };
  }
  const fraction = Math.max(0, Math.min(1, active.done / active.total));
  return {
    state: 'pending',
    label: `Syncing ${active.done}/${active.total}`,
    spinning: true,
    fraction,
  };
}
