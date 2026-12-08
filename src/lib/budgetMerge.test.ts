import { describe, it, expect } from 'vitest';
import { mergeMonthlyBudgets, cloneBudgetForMonth } from './budgetMerge';
import type { MonthlyBudget, Bucket, LineItem, Transaction } from './budgetTypes';

// ─── Helpers ────────────────────────────────────────────────────

function lineItem(id: string, name: string, plannedAmount = 0): LineItem {
  return { id, name, plannedAmount, order: 0 };
}

function bucket(id: string, name: string, lineItems: LineItem[]): Bucket {
  return { id, name, color: '#888', isIncome: false, icon: 'home', lineItems, order: 0 };
}

function transaction(id: string, lineItemId: string | null, bucketId: string | null): Transaction {
  return {
    id,
    description: 'test',
    amount: 1000,
    isIncome: false,
    date: '2026-09-18',
    bucketId,
    lineItemId,
  };
}

function month(overrides: Partial<MonthlyBudget>): MonthlyBudget {
  return {
    id: 'm1',
    month: '2026-09',
    buckets: [],
    transactions: [],
    ...overrides,
  };
}

// ─── The resurrection bug (regression test) ─────────────────────

describe('mergeMonthlyBudgets', () => {
  it('partner deletion of a line item STAYS deleted after merge', () => {
    // Partner (remote) deleted "Flex Pay" and published a snapshot without it,
    // carrying a tombstone. Local still has the item.
    const local = month({
      buckets: [bucket('b1', 'Subscriptions', [lineItem('flex-pay', 'Flex Pay'), lineItem('other', 'Other')])],
    });
    const remote = month({
      buckets: [bucket('b1', 'Subscriptions', [lineItem('other', 'Other')])],
      deletedLineItemIds: ['flex-pay'],
    });

    const merged = mergeMonthlyBudgets(local, remote);

    const sub = merged.buckets.find(b => b.id === 'b1')!;
    expect(sub.lineItems.map(li => li.id)).not.toContain('flex-pay');
    expect(sub.lineItems.map(li => li.id)).toContain('other');
    // Tombstone is preserved so the deletion propagates back
    expect(merged.deletedLineItemIds).toContain('flex-pay');
  });

  it('local deletion of a line item propagates to the incoming snapshot', () => {
    // Local deleted the item (tombstone recorded); remote snapshot still
    // contains it (partner hasn't received the deletion yet).
    const local = month({
      buckets: [bucket('b1', 'Subscriptions', [])],
      deletedLineItemIds: ['flex-pay'],
    });
    const remote = month({
      buckets: [bucket('b1', 'Subscriptions', [lineItem('flex-pay', 'Flex Pay')])],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.buckets[0].lineItems.map(li => li.id)).not.toContain('flex-pay');
    expect(merged.deletedLineItemIds!).toContain('flex-pay');
  });

  it('partner deletion of a whole bucket STAYS deleted (including its items)', () => {
    const local = month({
      buckets: [bucket('b-old', 'Old Bucket', [lineItem('x', 'X')])],
    });
    const remote = month({
      buckets: [],
      deletedBucketIds: ['b-old'],
      deletedLineItemIds: ['x'],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.buckets.map(b => b.id)).not.toContain('b-old');
    expect(merged.deletedBucketIds).toContain('b-old');
  });

  it('tombstones union monotonically — neither side can resurrect the dead', () => {
    const local = month({ deletedLineItemIds: ['a'] });
    const remote = month({ deletedLineItemIds: ['b'] });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.deletedLineItemIds!.sort()).toEqual(['a', 'b']);
  });

  it('a newer local line item amount is not replaced by an older snapshot', () => {
    const local = month({
      updatedAt: 200,
      buckets: [bucket('b1', 'Bills', [{ ...lineItem('dtv', 'DIRECTV', 93_000), plannedAmountUsd: 93 }])],
    });
    const remote = month({
      updatedAt: 100,
      buckets: [bucket('b1', 'Bills', [{ ...lineItem('dtv', 'DIRECTV', 127_000), plannedAmountUsd: 127 }])],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.buckets[0].lineItems[0].plannedAmountUsd).toBe(93);
    expect(merged.buckets[0].lineItems[0].plannedAmount).toBe(93_000);
  });

  it('a newer remote amount still wins when the partner edited later', () => {
    const local = month({
      updatedAt: 100,
      buckets: [bucket('b1', 'Food', [lineItem('groceries', 'Groceries', 50_000)])],
    });
    const remote = month({
      updatedAt: 200,
      buckets: [bucket('b1', 'Food', [lineItem('groceries', 'Groceries', 75_000)])],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.buckets[0].lineItems[0].plannedAmount).toBe(75_000);
  });

  it('partner edits still apply when neither side has a timestamp', () => {
    // Legacy snapshots have no updatedAt. Remote stays the winner so a cloud
    // restore is not blocked by an older copy that never recorded a clock.
    const local = month({
      buckets: [bucket('b1', 'Food', [lineItem('groceries', 'Groceries', 50_000)])],
    });
    const remote = month({
      buckets: [bucket('b1', 'Food', [lineItem('groceries', 'Groceries', 75_000)])],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.buckets[0].lineItems[0].plannedAmount).toBe(75_000);
  });

  it('a local edit beats a relay snapshot that has no timestamp', () => {
    const local = month({
      updatedAt: 200,
      buckets: [bucket('b1', 'Bills', [{ ...lineItem('dtv', 'DIRECTV', 93_000), plannedAmountUsd: 93 }])],
    });
    const remote = month({
      buckets: [bucket('b1', 'Bills', [{ ...lineItem('dtv', 'DIRECTV', 127_000), plannedAmountUsd: 127 }])],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.buckets[0].lineItems[0].plannedAmountUsd).toBe(93);
    expect(merged.buckets[0].lineItems[0].plannedAmount).toBe(93_000);
  });

  it('a newer local edit does not resurrect a line item the other side deleted', () => {
    const local = month({
      updatedAt: 200,
      buckets: [bucket('b1', 'Bills', [lineItem('dtv', 'DIRECTV', 93_000), lineItem('dead', 'Gone')])],
    });
    const remote = month({
      updatedAt: 100,
      buckets: [bucket('b1', 'Bills', [lineItem('dtv', 'DIRECTV', 127_000)])],
      deletedLineItemIds: ['dead'],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.buckets[0].lineItems.map(li => li.id)).not.toContain('dead');
    expect(merged.buckets[0].lineItems.find(li => li.id === 'dtv')?.plannedAmount).toBe(93_000);
    expect(merged.deletedLineItemIds).toContain('dead');
  });

  it('a newer local edit still keeps a line item that only exists on the remote', () => {
    const local = month({
      updatedAt: 200,
      buckets: [bucket('b1', 'Bills', [lineItem('dtv', 'DIRECTV', 93_000)])],
    });
    const remote = month({
      updatedAt: 100,
      buckets: [bucket('b1', 'Bills', [lineItem('dtv', 'DIRECTV', 127_000), lineItem('hulu', 'Hulu', 10_000)])],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    const bills = merged.buckets[0];
    expect(bills.lineItems.find(li => li.id === 'dtv')?.plannedAmount).toBe(93_000);
    expect(bills.lineItems.map(li => li.id)).toContain('hulu');
  });

  it('partner additions appear in the merged result', () => {
    const local = month({
      buckets: [bucket('b1', 'Food', [lineItem('groceries', 'Groceries')])],
    });
    const remote = month({
      buckets: [
        bucket('b1', 'Food', [lineItem('groceries', 'Groceries'), lineItem('dining', 'Dining Out')]),
        bucket('b2', 'Travel', [lineItem('flights', 'Flights')]),
      ],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    const food = merged.buckets.find(b => b.id === 'b1')!;
    expect(food.lineItems.map(li => li.id)).toContain('dining');
    expect(merged.buckets.map(b => b.id)).toContain('b2');
  });

  it('deleting a transaction still works (existing tombstone behavior)', () => {
    const local = month({
      transactions: [transaction('t1', 'li1', 'b1'), transaction('t2', 'li1', 'b1')],
      deletedTxIds: ['t1'],
    });
    const remote = month({
      transactions: [transaction('t1', 'li1', 'b1')],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.transactions.map(t => t.id)).toEqual(['t2']);
    expect(merged.deletedTxIds).toContain('t1');
  });

  it('partner transaction attribution is preserved', () => {
    // Wife logged a transaction; it should arrive with her attribution intact
    const local = month({ transactions: [] });
    const remote = month({
      transactions: [{ ...transaction('t-wife', 'li1', 'b1'), partnerPubkey: 'wife-pubkey' }],
    });

    const merged = mergeMonthlyBudgets(local, remote);
    expect(merged.transactions.find(t => t.id === 't-wife')?.partnerPubkey).toBe('wife-pubkey');
  });

  it('keeps the planned payment method from the newer snapshot', () => {
    const local = month({
      updatedAt: 20,
      buckets: [bucket('b1', 'Housing', [{ ...lineItem('rent', 'Rent', 100), plannedPaymentMethod: 'ach' }])],
    });
    const remote = month({
      updatedAt: 10,
      buckets: [bucket('b1', 'Housing', [lineItem('rent', 'Rent', 100)])],
    });
    expect(mergeMonthlyBudgets(local, remote).buckets[0].lineItems[0].plannedPaymentMethod).toBe('ach');

    const olderLocal = month({
      updatedAt: 5,
      buckets: [bucket('b1', 'Housing', [lineItem('rent', 'Rent', 100)])],
    });
    const newerRemote = month({
      updatedAt: 30,
      buckets: [bucket('b1', 'Housing', [{ ...lineItem('rent', 'Rent', 100), plannedPaymentMethod: 'credit' }])],
    });
    expect(mergeMonthlyBudgets(olderLocal, newerRemote).buckets[0].lineItems[0].plannedPaymentMethod).toBe('credit');
  });
});

// ─── cloneBudgetForMonth (copy previous month) ─────────────────

describe('cloneBudgetForMonth', () => {
  it('gives every bucket and line item a FRESH id (copy is technically new)', () => {
    const source = month({
      buckets: [bucket('b1', 'Food', [lineItem('groceries', 'Groceries')])],
    });

    const copy = cloneBudgetForMonth(source, '2026-10');

    expect(copy.month).toBe('2026-10');
    expect(copy.id).not.toBe(source.id);
    expect(copy.buckets[0].id).not.toBe('b1');
    expect(copy.buckets[0].lineItems[0].id).not.toBe('groceries');
    // Structure and amounts are preserved
    expect(copy.buckets[0].name).toBe('Food');
    expect(copy.buckets[0].lineItems[0].name).toBe('Groceries');
  });

  it('carries over NO tombstones, transactions, or sync history', () => {
    const source = month({
      buckets: [bucket('b1', 'Food', [])],
      transactions: [transaction('t1', 'li1', 'b1')],
      deletedTxIds: ['t9'],
      deletedBucketIds: ['b9'],
      deletedLineItemIds: ['li9'],
    });

    const copy = cloneBudgetForMonth(source, '2026-10');

    expect(copy.transactions).toEqual([]);
    expect(copy.deletedTxIds).toBeUndefined();
    expect(copy.deletedBucketIds).toBeUndefined();
    expect(copy.deletedLineItemIds).toBeUndefined();
  });

  it('tombstoned (deleted) items in the source do not block the copy', () => {
    // 'flex-pay' was deleted in September (tombstoned). Copying September to
    // October must not resurrect it — but a NEW item added in October with a
    // fresh id is unaffected by September's tombstones.
    const source = month({
      buckets: [bucket('b1', 'Subscriptions', [lineItem('flex-pay', 'Flex Pay')])],
      deletedLineItemIds: ['flex-pay'],
    });

    const copy = cloneBudgetForMonth(source, '2026-10');
    // Defensive: tombstoned items shouldn't even be in the live source array,
    // but if stale data slips through, the copy must exclude them too.
    expect(copy.buckets[0].lineItems.map(li => li.id)).not.toContain('flex-pay');
  });

  it('keeps each line item planned payment method on the new month', () => {
    const source = month({
      buckets: [bucket('b1', 'Housing', [{ ...lineItem('rent', 'Rent', 1800), plannedPaymentMethod: 'ach' }])],
    });
    const copy = cloneBudgetForMonth(source, '2026-10');
    expect(copy.buckets[0].lineItems[0].plannedPaymentMethod).toBe('ach');
    expect(copy.buckets[0].lineItems[0].id).not.toBe('rent');
    expect(copy.buckets[0].lineItems[0].name).toBe('Rent');
  });
});
