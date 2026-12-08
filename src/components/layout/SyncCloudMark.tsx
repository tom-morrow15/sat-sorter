import type { ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { getBackupSnapshot, subscribeBackup } from '@/lib/budgetBackup/status';
import { partnerTransferCounts, presentNavSync } from '@/lib/budgetBackup/navSync';
import { useSharedSync } from '@/components/budget/PartnerSyncWrapper';
import { cn } from '@/lib/utils';

export function useNavSync() {
  const snapshot = useSyncExternalStore(subscribeBackup, getBackupSnapshot, getBackupSnapshot);
  const shared = useSharedSync();
  return presentNavSync({
    state: snapshot.state,
    text: snapshot.text,
    progress: snapshot.progress,
    partner: partnerTransferCounts(shared?.thread.thread),
  });
}

/** Cloud icon with a progress ring while months are being sent. */
export function SyncCloudMark({
  spinning,
  fraction,
  className,
  children,
}: {
  spinning: boolean;
  fraction: number | null;
  className?: string;
  children: ReactNode;
}) {
  const turn = fraction == null ? 0.08 : Math.max(0.08, fraction);
  return (
    <span className={cn('relative inline-flex h-8 w-8 items-center justify-center', className)}>
      {spinning && (
        <svg className="absolute inset-0 h-8 w-8 -rotate-90" viewBox="0 0 32 32" aria-hidden="true">
          <circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
          <circle
            cx="16"
            cy="16"
            r="13"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${turn * 82} 82`}
          />
        </svg>
      )}
      {children}
    </span>
  );
}
