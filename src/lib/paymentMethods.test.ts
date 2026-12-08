import { describe, expect, it } from 'vitest';
import { createDefaultBuckets, normalizeBudgetState, type MonthlyBudget } from './budgetTypes';
import {
  derivePaymentMethodBreakdown,
  patchLineItem,
  paymentGaugeModel,
  readPlannedMethod,
  resolvePaymentGroup,
  starterPaymentChoices,
  suggestPlannedMethod,
  transactionMethodOptions,
} from './paymentMethods';

describe('resolvePaymentGroup', () => {
  it('maps the five canonical labels and ids', () => {
    expect(resolvePaymentGroup('ACH')).toBe('ach');
    expect(resolvePaymentGroup('Cash/Debit')).toBe('cash');
    expect(resolvePaymentGroup('Credit')).toBe('credit');
    expect(resolvePaymentGroup('Bitcoin')).toBe('bitcoin');
    expect(resolvePaymentGroup('Savings')).toBe('savings');
    expect(resolvePaymentGroup('ach')).toBe('ach');
  });

  it('maps older free-text methods onto the five groups', () => {
    expect(resolvePaymentGroup('Citi Credit Card')).toBe('credit');
    expect(resolvePaymentGroup('Visa')).toBe('credit');
    expect(resolvePaymentGroup('Debit Card')).toBe('cash');
    expect(resolvePaymentGroup('Cash')).toBe('cash');
    expect(resolvePaymentGroup('BTC')).toBe('bitcoin');
    expect(resolvePaymentGroup('Lightning')).toBe('bitcoin');
    expect(resolvePaymentGroup('Checking')).toBe('ach');
    expect(resolvePaymentGroup('Bank of America')).toBe('ach');
    expect(resolvePaymentGroup('HYSA transfer')).toBe('savings');
  });

  it('leaves blank and unknown methods unset', () => {
    expect(resolvePaymentGroup(undefined)).toBeNull();
    expect(resolvePaymentGroup('')).toBeNull();
    expect(resolvePaymentGroup('none')).toBeNull();
    expect(resolvePaymentGroup('Venmo')).toBeNull();
  });
});

describe('suggestPlannedMethod', () => {
  it('suggests the obvious starter names and leaves the rest open', () => {
    const expected: Record<string, string | undefined> = {
      'Rent/Mortgage': 'ach',
      Utilities: 'ach',
      Insurance: 'ach',
      Gas: 'cash',
      'Car Payment': 'ach',
      'Car Insurance': 'ach',
      Groceries: 'cash',
      Restaurants: 'credit',
      Entertainment: 'credit',
      Subscriptions: 'credit',
      'Emergency Fund': 'savings',
      'Bitcoin Stack': 'bitcoin',
      Salary: undefined,
      Gifts: undefined,
    };
    for (const [name, method] of Object.entries(expected)) {
      expect({ name, method: suggestPlannedMethod(name) }).toEqual({ name, method });
    }
  });

  it('uses those suggestions for a brand-new budget, and skips income', () => {
    const rows = starterPaymentChoices(createDefaultBuckets());
    expect(rows.some((row) => row.name === 'Salary')).toBe(false);
    expect(rows.find((row) => row.name === 'Rent/Mortgage')?.method).toBe('ach');
    expect(rows.find((row) => row.name === 'Emergency Fund')?.method).toBe('savings');
    expect(rows.find((row) => row.name === 'Bitcoin Stack')?.method).toBe('bitcoin');
    expect(rows.find((row) => row.name === 'Groceries')?.method).toBe('cash');
  });
});

describe('transactionMethodOptions', () => {
  it('always offers the five groups and keeps a saved custom method', () => {
    const options = transactionMethodOptions(['Citi Credit Card', 'ACH', 'Venmo']);
    expect(options.filter((option) => !option.custom).map((option) => option.value)).toEqual([
      'ACH', 'Cash/Debit', 'Credit', 'Bitcoin', 'Savings',
    ]);
    expect(options.find((option) => option.value === 'Citi Credit Card')?.method).toBe('credit');
    expect(options.find((option) => option.value === 'Venmo')?.method).toBeUndefined();
    expect(options.filter((option) => option.value.toLowerCase() === 'ach')).toHaveLength(1);
  });
});

describe('patchLineItem', () => {
  it('clears the planned method by removing the key', () => {
    const next = patchLineItem(
      { id: 'rent', name: 'Rent', plannedAmount: 1, order: 0, plannedPaymentMethod: 'ach' },
      { plannedPaymentMethod: undefined },
    );
    expect(next).not.toHaveProperty('plannedPaymentMethod');
    expect(next.name).toBe('Rent');
  });
});

describe('derivePaymentMethodBreakdown', () => {
  const budget: MonthlyBudget = {
    id: 'm',
    month: '2026-12',
    buckets: [
      {
        id: 'h',
        name: 'Housing',
        color: '#000',
        icon: 'home',
        isIncome: false,
        order: 0,
        lineItems: [
          { id: 'rent', name: 'Rent', plannedAmount: 0, plannedAmountUsd: 1800, order: 0, plannedPaymentMethod: 'ach' },
          { id: 'night', name: 'Date night', plannedAmount: 0, plannedAmountUsd: 800, order: 1, plannedPaymentMethod: 'credit' },
          { id: 'misc', name: 'Misc', plannedAmount: 0, plannedAmountUsd: 50, order: 2 },
          { id: 'stack', name: 'Bitcoin Stack', plannedAmount: 0, plannedAmountUsd: 100, order: 3, plannedPaymentMethod: 'bitcoin' },
          { id: 'save', name: 'Emergency', plannedAmount: 0, plannedAmountUsd: 400, order: 4, plannedPaymentMethod: 'savings' },
        ],
      },
      {
        id: 'in',
        name: 'Income',
        color: '#0f0',
        icon: 'wallet',
        isIncome: true,
        order: 1,
        lineItems: [
          { id: 'sal', name: 'Salary', plannedAmount: 0, plannedAmountUsd: 5000, order: 0, plannedPaymentMethod: 'ach' },
        ],
      },
    ],
    transactions: [
      { id: 't1', amount: 1, amountUsd: 900, description: 'rent', date: '2026-12-01', lineItemId: 'rent', bucketId: 'h', isIncome: false, paymentMethod: 'ACH' },
      { id: 't2', amount: 1, amountUsd: 910, description: 'dinner', date: '2026-12-02', lineItemId: 'night', bucketId: 'h', isIncome: false, paymentMethod: 'Citi Credit Card' },
      { id: 't3', amount: 1, amountUsd: 40, description: 'venmo', date: '2026-12-03', lineItemId: null, bucketId: null, isIncome: false, paymentMethod: 'Venmo' },
      { id: 't4', amount: 1, amountUsd: 5000, description: 'payday', date: '2026-12-01', lineItemId: 'sal', bucketId: 'in', isIncome: true, paymentMethod: 'ACH' },
      { id: 't5', amount: 1, amountUsd: 250, description: 'set aside', date: '2026-12-04', lineItemId: 'save', bucketId: 'h', isIncome: false, paymentMethod: 'Savings' },
      { id: 't6', amount: 1, amountUsd: 60, description: 'stack', date: '2026-12-05', lineItemId: 'stack', bucketId: 'h', isIncome: false, paymentMethod: 'BTC' },
    ],
  };

  it('sums the plan by line item and fills each slice from the transaction method', () => {
    const slices = derivePaymentMethodBreakdown(budget, 100_000);
    const byId = Object.fromEntries(slices.map((slice) => [slice.id, slice]));

    expect(byId.ach).toMatchObject({ plannedUsd: 1800, spentUsd: 900, remainingUsd: 900, isOver: false });
    expect(byId.credit).toMatchObject({ plannedUsd: 800, spentUsd: 910, remainingUsd: -110, isOver: true });
    expect(byId.bitcoin).toMatchObject({ plannedUsd: 100, spentUsd: 60, isOver: false });
    expect(byId.savings).toMatchObject({ plannedUsd: 400, spentUsd: 250, isSavings: true, isOver: false });
    expect(byId.unset).toMatchObject({ plannedUsd: 50, spentUsd: 40, isOver: false });
    expect(byId.cash).toBeUndefined();
  });

  it('sizes gauge slices by the plan, even when a method is over', () => {
    const model = paymentGaugeModel(derivePaymentMethodBreakdown(budget, 100_000));
    const credit = model.segments.find((segment) => segment.id === 'credit');
    expect(credit?.value).toBe(800);
    expect(credit?.fill).toBeCloseTo(910 / 800);
    expect(model.totalPlannedUsd).toBe(1800 + 800 + 50 + 100 + 400);
    expect(model.totalLoggedUsd).toBe(900 + 910 + 40 + 60 + 250);
  });

  it('sizes an unplanned month by what was logged', () => {
    const unplanned: MonthlyBudget = {
      ...budget,
      buckets: budget.buckets.map((bucket) => ({
        ...bucket,
        lineItems: bucket.lineItems.map((item) => ({ ...item, plannedAmountUsd: 0, plannedPaymentMethod: undefined })),
      })),
    };
    const model = paymentGaugeModel(derivePaymentMethodBreakdown(unplanned, 100_000));
    expect(model.totalPlannedUsd).toBe(0);
    expect(model.segments.every((segment) => segment.fill === 1)).toBe(true);
    expect(model.segments.find((segment) => segment.id === 'credit')?.value).toBe(910);
  });
});

describe('legacy budgets', () => {
  it('keeps an optional planned method and still loads a budget that omits it', () => {
    const withMethod = normalizeBudgetState({
      currentMonth: '2026-12',
      currency: 'usd',
      budgets: [{
        id: 'm',
        month: '2026-12',
        transactions: [],
        buckets: [{
          id: 'b',
          name: 'Housing',
          color: '#000',
          icon: 'home',
          isIncome: false,
          order: 0,
          lineItems: [{ id: 'rent', name: 'Rent', plannedAmount: 1, order: 0, plannedPaymentMethod: 'ach' }],
        }],
      }],
    });
    expect(withMethod.budgets[0].buckets[0].lineItems[0].plannedPaymentMethod).toBe('ach');
    expect(readPlannedMethod(withMethod.budgets[0].buckets[0].lineItems[0].plannedPaymentMethod)).toBe('ach');

    const legacy = normalizeBudgetState({
      currentMonth: '2026-12',
      budgets: [{
        id: 'm',
        month: '2026-12',
        transactions: [],
        buckets: [{
          id: 'b',
          name: 'Housing',
          color: '#000',
          icon: 'home',
          isIncome: false,
          order: 0,
          lineItems: [{ id: 'rent', name: 'Rent', plannedAmount: 1, order: 0 }],
        }],
      }],
    });
    expect(legacy.budgets[0].buckets[0].lineItems[0].plannedPaymentMethod).toBeUndefined();
    expect(readPlannedMethod('not-a-method')).toBeUndefined();
  });
});
