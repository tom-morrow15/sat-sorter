import { describe, expect, it } from 'vitest';
import type { BudgetState, MonthlyBudget } from '@/lib/budgetTypes';
import { isAllowedRelayUrl } from '@/lib/relayUrl';
import { dTagForKey, MANIFEST_KEY } from '@/lib/budgetBackup/protocol';
import {
  backoffDelayMs,
  chooseMonthForRestore,
  collectEventsByTag,
  describeSync,
  isPublishConfirmed,
  jobsReady,
  markAttempt,
  mergeImportedBudget,
  mergeMonthsNewest,
  missingMonths,
  newestByDTag,
  planReconcile,
  releaseForOnline,
  runInSeries,
  upsertJob,
  type PublishJob,
  type TaggedEvent,
} from '@/lib/budgetBackup/rules';

function job(partial: Partial<PublishJob> & Pick<PublishJob, 'key' | 'payloadHash'>): PublishJob {
  return {
    id: `pk:${partial.key}`,
    pubkey: 'pk',
    enqueuedAt: 0,
    attempts: 0,
    nextAttemptAt: 0,
    status: 'pending',
    ...partial,
  };
}

function month(name: string, updatedAt?: number, extra = ''): MonthlyBudget {
  return {
    id: name,
    month: name,
    buckets: [],
    transactions: extra ? [{ id: extra, description: extra, amount: 1, isIncome: false, date: `${name}-01`, bucketId: null, lineItemId: null }] : [],
    updatedAt,
  };
}

function budget(budgets: MonthlyBudget[]): BudgetState {
  return {
    currentMonth: '2026-12',
    currency: 'sats',
    budgets,
    accessibleBudgets: [],
  };
}

function event(key: string, createdAt: number, id: string): TaggedEvent {
  return {
    id,
    created_at: createdAt,
    content: '',
    tags: [['d', dTagForKey(key)]],
  };
}

describe('publish confirmation', () => {
  it('confirms when one private relay accepts the event', () => {
    expect(isPublishConfirmed([
      { url: 'ws://127.0.0.1:4869', ok: true, private: true },
      { url: 'wss://relay.damus.io', ok: false, private: false },
    ])).toBe(true);
  });

  it('confirms when two public relays accept and rejects a single public OK', () => {
    expect(isPublishConfirmed([
      { url: 'wss://a.example', ok: true, private: false },
      { url: 'wss://b.example', ok: false, private: false },
    ])).toBe(false);
    expect(isPublishConfirmed([
      { url: 'wss://a.example', ok: true, private: false },
      { url: 'wss://b.example', ok: true, private: false },
    ])).toBe(true);
  });
});

describe('publish queue', () => {
  it('keeps one job per month and replaces it when the payload changes', () => {
    let jobs: PublishJob[] = [];
    jobs = upsertJob(jobs, { pubkey: 'pk', key: '2026-12', payloadHash: 'h1' }, 100);
    jobs = upsertJob(jobs, { pubkey: 'pk', key: '2026-12', payloadHash: 'h1' }, 200);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.attempts).toBe(0);
    jobs = upsertJob(jobs, { pubkey: 'pk', key: '2026-12', payloadHash: 'h2' }, 300);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.payloadHash).toBe('h2');
    expect(jobs[0]?.status).toBe('pending');
    jobs = upsertJob(jobs, { pubkey: 'pk', key: '2026-11', payloadHash: 'h3' }, 400);
    expect(jobs.map((item) => item.key).sort()).toEqual(['2026-11', '2026-12']);
  });

  it('retries with backoff and does not run a job before it is due', () => {
    expect(backoffDelayMs(1)).toBe(5_000);
    expect(backoffDelayMs(2)).toBe(15_000);
    expect(backoffDelayMs(3)).toBe(45_000);
    expect(backoffDelayMs(10)).toBe(15 * 60 * 1000);

    let pending = job({ key: '2026-12', payloadHash: 'h1', nextAttemptAt: 1_000 });
    pending = markAttempt(pending, { confirmed: false, error: 'need another relay' }, 1_000);
    expect(pending.status).toBe('error');
    expect(pending.nextAttemptAt).toBe(6_000);
    expect(jobsReady([pending], 5_000, true)).toEqual([]);
    expect(jobsReady([pending], 6_000, true)).toHaveLength(1);
    expect(jobsReady([pending], 9_000, false)).toEqual([]);

    const released = releaseForOnline([pending], 2_000);
    expect(released[0]?.nextAttemptAt).toBe(2_000);
    const confirmed = markAttempt(pending, { confirmed: true }, 9_000);
    expect(confirmed.status).toBe('confirmed');
    expect(jobsReady([confirmed], 9_000, true)).toEqual([]);
  });
});

describe('newest month wins', () => {
  it('does not replace a newer local month with an older relay copy', () => {
    const chosen = chooseMonthForRestore(
      month('2026-12', 200, 'full'),
      { data: month('2026-12', 100, 'partial'), createdAt: 150 },
    );
    expect(chosen?.source).toBe('local');
    expect(chosen?.data.transactions).toHaveLength(1);
  });

  it('takes the relay month when its stamp is newer', () => {
    const chosen = chooseMonthForRestore(
      month('2026-12', 50),
      { data: month('2026-12', 80, 'remote'), createdAt: 80 },
    );
    expect(chosen?.source).toBe('remote');
  });

  it('keeps an undated local month instead of trusting a relay timestamp', () => {
    const local = month('2026-12', undefined, 'phone');
    delete local.updatedAt;
    const chosen = chooseMonthForRestore(local, { data: month('2026-12', 10, 'old'), createdAt: 999 });
    expect(chosen?.source).toBe('local');
  });

  it('keeps the newest event per month by created_at', () => {
    const chosen = newestByDTag([
      event('2026-12', 10, 'a'),
      event('2026-12', 30, 'c'),
      event('2026-12', 20, 'b'),
      event('2026-11', 5, 'd'),
    ]);
    expect(chosen.get('2026-12')?.id).toBe('c');
    expect(chosen.get('2026-11')?.id).toBe('d');
  });

  it('merges an import by the newest month and lists what changed', () => {
    const merged = mergeImportedBudget(
      budget([month('2026-12', 50, 'local'), month('2026-11', 10)]),
      budget([month('2026-12', 40, 'older'), month('2026-10', 5, 'new')]),
    );
    expect(merged.changedMonths).toEqual(['2026-10']);
    expect(merged.state.budgets.map((item) => item.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(merged.state.budgets.find((item) => item.month === '2026-12')?.transactions[0]?.id).toBe('local');
    expect(merged.state.budgetKeypair).toBeUndefined();
  });

  it('merges two month lists the same way', () => {
    const { months, changed } = mergeMonthsNewest(
      [month('2026-12', 20)],
      [month('2026-12', 30, 'newer')],
    );
    expect(changed).toEqual(['2026-12']);
    expect(months[0]?.transactions[0]?.id).toBe('newer');
  });
});

describe('missing months and reconcile', () => {
  it('reports manifest months that never arrived', () => {
    expect(missingMonths(['2026-11', '2026-12', '2026-10'], ['2026-11'])).toEqual(['2026-12', '2026-10']);
  });

  it('asks again for a month the first pass missed', async () => {
    const seen: string[][] = [];
    const result = await collectEventsByTag(
      ['wss://relay.example'],
      [dTagForKey('2026-11'), dTagForKey('2026-12')],
      async (_url, tags) => {
        seen.push(tags);
        if (tags.includes(dTagForKey('2026-12')) && seen.length === 1) {
          return [event('2026-11', 4, 'nov')].filter((item) => tags.includes(item.tags[0]?.[1] ?? ''));
        }
        if (tags.includes(dTagForKey('2026-12'))) return [event('2026-12', 8, 'dec')];
        return [event('2026-11', 4, 'nov')];
      },
    );
    expect(result.missing).toEqual([]);
    expect(result.byTag.get('2026-12')?.id).toBe('dec');
    expect(seen.length).toBeGreaterThan(1);
  });

  it('enqueues local months that are newer or missing and skips a matching relay copy', () => {
    const plan = planReconcile(
      [
        { key: '2026-12', payloadHash: 'new', updatedAt: 20 },
        { key: '2026-11', payloadHash: 'same', updatedAt: 10 },
        { key: '2026-10', payloadHash: 'only-local', updatedAt: 5 },
        { key: MANIFEST_KEY, payloadHash: 'manifest', updatedAt: 20 },
      ],
      new Map([
        ['2026-12', { key: '2026-12', payloadHash: 'old', updatedAt: 10, createdAt: 10 }],
        ['2026-11', { key: '2026-11', payloadHash: 'same', updatedAt: 10, createdAt: 10 }],
        [MANIFEST_KEY, { key: MANIFEST_KEY, payloadHash: 'manifest', createdAt: 15 }],
      ]),
      true,
    );
    expect(plan.enqueue.sort()).toEqual(['2026-10', '2026-12']);
    expect(plan.verified.sort()).toEqual(['2026-11', MANIFEST_KEY].sort());
  });

  it('enqueues every local month when no relay could be reached', () => {
    const plan = planReconcile(
      [{ key: '2026-12', payloadHash: 'h', updatedAt: 1 }],
      new Map(),
      false,
    );
    expect(plan.enqueue).toEqual(['2026-12']);
    expect(plan.verified).toEqual([]);
  });

  it('republishes a month that still uses a readable d-tag', () => {
    const plan = planReconcile(
      [{ key: '2026-12', payloadHash: 'same', updatedAt: 10 }],
      new Map([['2026-12', { key: '2026-12', payloadHash: 'same', updatedAt: 10, createdAt: 10, legacy: true, legacyEventId: 'ab'.repeat(32) }]]),
      true,
    );
    expect(plan.enqueue).toEqual(['2026-12']);
    expect(plan.verified).toEqual([]);
  });

  it('does not enqueue a month when the relay copy is strictly newer', () => {
    const plan = planReconcile(
      [{ key: '2026-12', payloadHash: 'local', updatedAt: 5 }],
      new Map([['2026-12', { key: '2026-12', payloadHash: 'remote', updatedAt: 9, createdAt: 9 }]]),
      true,
    );
    expect(plan.enqueue).toEqual([]);
    expect(plan.verified).toEqual([]);
  });
});

describe('sync status', () => {
  const base = { loggedIn: true, canSync: true, online: true, pending: 0, failed: 0, publishing: false, unverified: 0 };

  it('says Synced only when nothing is left to verify', () => {
    expect(describeSync(base)).toEqual({ state: 'synced', text: 'Synced' });
  });

  it('says how many saves are pending', () => {
    expect(describeSync({ ...base, pending: 3 })).toEqual({ state: 'pending', text: '3 pending' });
  });

  it('says Offline when the phone is offline and work remains', () => {
    expect(describeSync({ ...base, online: false, pending: 2 })).toEqual({ state: 'offline', text: 'Offline' });
    expect(describeSync({ ...base, loggedIn: false, pending: 2 })).toEqual({ state: 'offline', text: 'Offline' });
  });

  it('says Error after a failed attempt that will retry', () => {
    expect(describeSync({ ...base, pending: 1, failed: 1 })).toEqual({ state: 'error', text: 'Error' });
  });

  it('stays Synced while offline once every month is confirmed', () => {
    expect(describeSync({ ...base, online: false })).toEqual({ state: 'synced', text: 'Synced' });
  });
});

describe('relay addresses', () => {
  it('allows cleartext only back to this phone', () => {
    expect(isAllowedRelayUrl('ws://127.0.0.1:4869')).toBe(true);
    expect(isAllowedRelayUrl('ws://localhost:4869')).toBe(true);
    expect(isAllowedRelayUrl('ws://[::1]:4869')).toBe(true);
    expect(isAllowedRelayUrl('ws://192.168.1.20:8080')).toBe(false);
    expect(isAllowedRelayUrl('wss://umbrel.tailnet.ts.net')).toBe(true);
    expect(isAllowedRelayUrl('https://relay.damus.io')).toBe(false);
  });
});

describe('decryption batching', () => {
  it('runs one decrypt at a time', async () => {
    let active = 0;
    let maxActive = 0;
    await runInSeries([1, 2, 3, 4], async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return active;
    });
    expect(maxActive).toBe(1);
  });
});
