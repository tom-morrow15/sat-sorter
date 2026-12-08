import { describe, expect, it } from 'vitest';
import type { MonthlyBudget } from './budgetTypes';
import {
  acceptInvite,
  addAgent,
  agentMayWrite,
  applyNotes,
  diffAgainstBase,
  extrasAgainstBase,
  leaveBudget,
  noteIsActive,
  reduceBudget,
  removeAgent,
  revokeInvite,
  type BudgetNote,
  type Membership,
} from './budgetThread';

const OWNER = 'owner';
const WIFE = 'wife';

function note(partial: Partial<BudgetNote> & Pick<BudgetNote, 'id' | 'at' | 'op' | 'entity' | 'entityId'>): BudgetNote {
  return {
    budgetId: 'home',
    month: '2026-10',
    authorPubkey: OWNER,
    ...partial,
  };
}

function membership(): Membership {
  return {
    ownerPubkey: OWNER,
    active: [{ pubkey: WIFE, at: 100 }],
    pending: [{ pubkey: 'pending', at: 50 }],
    revoked: [],
    former: [],
  };
}

describe('budget thread', () => {
  it('keeps the later line amount and does not rewind it from an older backup', () => {
    const older = note({
      id: 'a',
      at: 1,
      op: 'upsert',
      entity: 'line',
      entityId: 'dtv',
      bucketId: 'bills',
      lineItem: { id: 'dtv', name: 'DIRECTV', plannedAmount: 127000, plannedAmountUsd: 127, order: 0 },
    });
    const newer = note({
      id: 'b',
      at: 2,
      op: 'upsert',
      entity: 'line',
      entityId: 'dtv',
      bucketId: 'bills',
      authorPubkey: WIFE,
      lineItem: { id: 'dtv', name: 'DIRECTV', plannedAmount: 93000, plannedAmountUsd: 93, order: 0 },
    });
    const budgets = reduceBudget(
      [{ authorPubkey: OWNER, budgets: applyNotes([], [older]), appliedNoteIds: ['a'] }],
      [older, newer],
    );
    const line = budgets[0].buckets[0].lineItems[0];
    expect(line.plannedAmountUsd).toBe(93);
  });

  it('applies the same note only once', () => {
    const add = note({
      id: 'tx1',
      at: 5,
      op: 'upsert',
      entity: 'transaction',
      entityId: 'groceries',
      authorPubkey: WIFE,
      transaction: {
        id: 'groceries',
        amount: 4000,
        amountUsd: 40,
        description: 'Groceries',
        date: '2026-10-04',
        lineItemId: 'food',
        bucketId: 'spend',
        isIncome: false,
        partnerPubkey: WIFE,
      },
    });
    const once = applyNotes([], [add, add]);
    expect(once[0].transactions).toHaveLength(1);
    expect(once[0].transactions[0].partnerPubkey).toBe(WIFE);
  });

  it('uses the fuller backup, then plays notes it does not include', () => {
    const first = note({
      id: 'a',
      at: 1,
      op: 'upsert',
      entity: 'line',
      entityId: 'rent',
      bucketId: 'bills',
      lineItem: { id: 'rent', name: 'Rent', plannedAmount: 100, plannedAmountUsd: 100, order: 0 },
    });
    const second = note({
      id: 'b',
      at: 2,
      op: 'upsert',
      entity: 'line',
      entityId: 'rent',
      bucketId: 'bills',
      lineItem: { id: 'rent', name: 'Rent', plannedAmount: 110, plannedAmountUsd: 110, order: 0 },
    });
    const budgets = reduceBudget(
      [
        { authorPubkey: WIFE, budgets: [], appliedNoteIds: [] },
        { authorPubkey: OWNER, budgets: applyNotes([], [first]), appliedNoteIds: ['a'] },
      ],
      [first, second],
    );
    expect(budgets[0].buckets[0].lineItems[0].plannedAmountUsd).toBe(110);
  });

  it('ignores notes from a partner after they leave, and keeps earlier ones', () => {
    const members = leaveBudget(membership(), WIFE, 200);
    const before = note({ id: 'before', at: 150, op: 'delete', entity: 'line', entityId: 'hulu', authorPubkey: WIFE });
    const after = note({ id: 'after', at: 250, op: 'delete', entity: 'line', entityId: 'netflix', authorPubkey: WIFE });
    expect(noteIsActive(members, before)).toBe(true);
    expect(noteIsActive(members, after)).toBe(false);
  });

  it('does not let a revoked invite become a partner', () => {
    const revoked = revokeInvite(membership(), 'pending', 80);
    const accepted = acceptInvite(revoked, 'pending', 90);
    expect(accepted.active.some((member) => member.pubkey === 'pending')).toBe(false);
    expect(accepted.pending).toHaveLength(0);
  });

  it('lets an agent add an expense, and ignores an agent that tries to change the plan', () => {
    const agents = addAgent([], 'a'.repeat(64), 100, 'Helper');
    const expense = note({
      id: 'expense',
      at: 150,
      op: 'upsert',
      entity: 'transaction',
      entityId: 'tx1',
      authorPubkey: 'a'.repeat(64),
      transaction: { id: 'tx1', amount: 0, amountUsd: 12, description: 'Lunch', date: '2026-10-16', lineItemId: null, bucketId: null, isIncome: false },
    });
    const edit = note({
      id: 'edit',
      at: 160,
      op: 'upsert',
      entity: 'line',
      entityId: 'rent',
      authorPubkey: 'a'.repeat(64),
    });
    expect(agentMayWrite(expense, agents)).toBe(true);
    expect(agentMayWrite(edit, agents)).toBe(false);
    const removed = removeAgent(agents, 'a'.repeat(64), 200);
    const members: Membership = {
      ownerPubkey: OWNER,
      active: [],
      pending: [],
      revoked: [],
      former: [{ pubkey: 'a'.repeat(64), at: 200, joinedAt: 100 }],
    };
    expect(noteIsActive(members, expense)).toBe(true);
    expect(noteIsActive(members, { ...expense, id: 'late', at: 250 })).toBe(false);
    expect(removed[0].removedAt).toBe(200);
    expect(addAgent(removed, 'a'.repeat(64), 300)).toBe(removed);
  });

  it('keeps a transaction that exists only on one phone during migration', () => {
    const base: MonthlyBudget[] = [{ id: '2027-01', month: '2027-01', buckets: [], transactions: [] }];
    const local: MonthlyBudget[] = [{
      id: '2027-01',
      month: '2027-01',
      buckets: [],
      transactions: [{
        id: 'only-hers',
        amount: 2500,
        amountUsd: 25,
        description: 'Coffee',
        date: '2027-01-02',
        lineItemId: null,
        bucketId: null,
        isIncome: false,
        partnerPubkey: WIFE,
      }],
    }];
    const notes = diffAgainstBase(base, local, WIFE, 'home', 10);
    const budgets = reduceBudget([{ authorPubkey: OWNER, budgets: base, appliedNoteIds: [] }], notes);
    expect(budgets.find((month) => month.month === '2027-01')?.transactions.map((tx) => tx.id)).toContain('only-hers');
  });

  it('does not let an older note rewind a newer change that is already applied', () => {
    const newer = note({
      id: 'new',
      at: 20,
      op: 'upsert',
      entity: 'line',
      entityId: 'dtv',
      bucketId: 'bills',
      lineItem: { id: 'dtv', name: 'DIRECTV', plannedAmount: 93000, plannedAmountUsd: 93, order: 0 },
    });
    const clocks: Record<string, number> = {};
    const current = applyNotes([], [newer], clocks);
    const older = note({
      id: 'old',
      at: 10,
      op: 'upsert',
      entity: 'line',
      entityId: 'dtv',
      bucketId: 'bills',
      lineItem: { id: 'dtv', name: 'DIRECTV', plannedAmount: 127000, plannedAmountUsd: 127, order: 0 },
    });
    const budgets = applyNotes(current, [older], clocks);
    expect(budgets[0].buckets[0].lineItems[0].plannedAmountUsd).toBe(93);
  });

  it('lets a later delete remove a transaction that was logged earlier', () => {
    const added = note({
      id: 'add',
      at: 10,
      op: 'upsert',
      entity: 'transaction',
      entityId: 'groceries',
      transaction: {
        id: 'groceries',
        amount: 4000,
        amountUsd: 40,
        description: 'Groceries',
        date: '2026-10-04',
        lineItemId: 'food',
        bucketId: 'spend',
        isIncome: false,
      },
    });
    const clocks: Record<string, number> = {};
    const current = applyNotes([], [added], clocks);
    const removed = note({ id: 'del', at: 30, op: 'delete', entity: 'transaction', entityId: 'groceries' });
    const budgets = applyNotes(current, [removed], clocks);
    expect(budgets[0].transactions).toHaveLength(0);
    expect(budgets[0].deletedTxIds).toContain('groceries');
  });

  it('does not delete his line items when her phone is missing them', () => {
    const base: MonthlyBudget[] = [{
      id: '2026-10',
      month: '2026-10',
      buckets: [{
        id: 'bills',
        name: 'Bills',
        color: '#888',
        icon: 'home',
        isIncome: false,
        order: 0,
        lineItems: [{ id: 'dtv', name: 'DIRECTV', plannedAmount: 127, plannedAmountUsd: 127, order: 0 }],
      }],
      transactions: [],
      updatedAt: 50,
    }];
    const local: MonthlyBudget[] = [{
      id: '2026-10',
      month: '2026-10',
      buckets: [],
      transactions: [],
      updatedAt: 10,
    }];
    const notes = extrasAgainstBase(base, local, WIFE, 'home', 60);
    expect(notes.some((note) => note.op === 'delete')).toBe(false);
    const budgets = applyNotes(base, notes);
    expect(budgets[0].buckets[0].lineItems[0].name).toBe('DIRECTV');
  });

  it('publishes a line note when only the planned payment method changes', () => {
    const line = { id: 'rent', name: 'Rent', plannedAmount: 100, plannedAmountUsd: 100, order: 0 };
    const base: MonthlyBudget[] = [{
      id: '2026-12',
      month: '2026-12',
      buckets: [{
        id: 'housing',
        name: 'Housing',
        color: '#888',
        icon: 'home',
        isIncome: false,
        order: 0,
        lineItems: [line],
      }],
      transactions: [],
    }];
    const local: MonthlyBudget[] = [{
      ...base[0],
      buckets: [{
        ...base[0].buckets[0],
        lineItems: [{ ...line, plannedPaymentMethod: 'ach' }],
      }],
    }];
    const notes = diffAgainstBase(base, local, OWNER, 'home', 10);
    const lineNote = notes.find((item) => item.entity === 'line' && item.op === 'upsert');
    expect(lineNote?.lineItem?.plannedPaymentMethod).toBe('ach');
    const budgets = applyNotes(base, notes);
    expect(budgets[0].buckets[0].lineItems[0].plannedPaymentMethod).toBe('ach');
  });

  it('publishes a transaction note when only the card name changes', () => {
    const tx = {
      id: 'dinner',
      amount: 5000,
      amountUsd: 50,
      description: 'Dinner',
      date: '2026-12-03',
      lineItemId: 'food',
      bucketId: 'spend',
      isIncome: false,
      paymentMethod: 'Credit',
    };
    const base: MonthlyBudget[] = [{
      id: '2026-12',
      month: '2026-12',
      buckets: [],
      transactions: [tx],
    }];
    const local: MonthlyBudget[] = [{
      ...base[0],
      transactions: [{ ...tx, paymentAccount: 'Citi Double Cash' }],
    }];
    const notes = diffAgainstBase(base, local, OWNER, 'home', 10);
    expect(notes.find((item) => item.entity === 'transaction')?.transaction?.paymentAccount).toBe('Citi Double Cash');
  });
});
