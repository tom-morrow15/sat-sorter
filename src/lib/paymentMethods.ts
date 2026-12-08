import type { Bucket, LineItem, MonthlyBudget, PlannedPaymentMethod, Transaction } from './budgetTypes';
import { lineItemBudgetedUsd, roundUsd, transactionUsd } from './budgetSelectors';
import { getTransactionAssignments } from './splitUtils';

/**
 * The five ways a household plans to pay. `storedValue` is what a new
 * transaction saves in the existing free-text `paymentMethod` field, so older
 * app versions still display a readable label.
 */
export const PLANNED_PAYMENT_METHODS = [
  { id: 'ach', label: 'ACH', storedValue: 'ACH', emoji: '🏦', color: 'hsl(var(--petrol))' },
  { id: 'cash', label: 'Cash/Debit', storedValue: 'Cash/Debit', emoji: '💵', color: 'hsl(var(--success))' },
  { id: 'credit', label: 'Credit', storedValue: 'Credit', emoji: '💳', color: 'hsl(var(--primary))' },
  { id: 'bitcoin', label: 'Bitcoin', storedValue: 'Bitcoin', emoji: '₿', color: 'hsl(var(--mustard))' },
  { id: 'savings', label: 'Savings', storedValue: 'Savings', emoji: '🔐', color: 'hsl(var(--vault))' },
] as const satisfies readonly {
  id: PlannedPaymentMethod;
  label: string;
  storedValue: string;
  emoji: string;
  color: string;
}[];

export const UNSET_PAYMENT = {
  id: 'unset' as const,
  label: 'Not set',
  emoji: '',
  color: 'hsl(var(--muted-foreground))',
};

const METHOD_IDS = new Set<string>(PLANNED_PAYMENT_METHODS.map((method) => method.id));

const EXACT_GROUPS: Record<string, PlannedPaymentMethod> = {};
for (const method of PLANNED_PAYMENT_METHODS) {
  EXACT_GROUPS[method.id] = method.id;
  EXACT_GROUPS[method.label.toLowerCase()] = method.id;
  EXACT_GROUPS[method.storedValue.toLowerCase()] = method.id;
}
Object.assign(EXACT_GROUPS, {
  cash: 'cash',
  debit: 'cash',
  'debit card': 'cash',
  'credit card': 'credit',
  btc: 'bitcoin',
  bank: 'ach',
  checking: 'ach',
} satisfies Record<string, PlannedPaymentMethod>);

export function methodById(id: PlannedPaymentMethod) {
  const method = PLANNED_PAYMENT_METHODS.find((item) => item.id === id);
  if (!method) throw new Error(`Unknown payment method ${id}`);
  return method;
}

/** Accept only the five ids. Anything else (including legacy strings) is unset. */
export function readPlannedMethod(value: unknown): PlannedPaymentMethod | undefined {
  return typeof value === 'string' && METHOD_IDS.has(value) ? value as PlannedPaymentMethod : undefined;
}

/**
 * Map a stored transaction payment method onto one of the five groups.
 * Canonical labels match exactly. Older free-text methods ("Citi Credit Card",
 * "Debit", "BTC") are grouped by keyword. Anything we cannot place stays unset.
 */
export function resolvePaymentGroup(value: string | undefined | null): PlannedPaymentMethod | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  if (!raw || raw === 'none' || raw === 'no payment method') return null;
  const exact = EXACT_GROUPS[raw];
  if (exact) return exact;

  if (/\b(bitcoin|btc|sats|lightning)\b|₿/.test(raw)) return 'bitcoin';
  if (/\b(savings|saving|vault|hysa)\b/.test(raw)) return 'savings';
  if (/\b(credit|visa|mastercard|amex|discover)\b/.test(raw)) return 'credit';
  if (/\b(debit|cash)\b/.test(raw)) return 'cash';
  if (/\b(ach|checking|echeck|e-check)\b/.test(raw) || /\bbank(\s+transfer)?\b/.test(raw)) return 'ach';
  return null;
}

/**
 * A starting guess for a brand-new budget's line items. Only obvious names
 * are filled in; everything else stays unset until the household chooses.
 */
export function suggestPlannedMethod(name: string): PlannedPaymentMethod | undefined {
  const n = name.trim().toLowerCase();
  if (!n) return undefined;
  if (/\b(bitcoin|btc)\b/.test(n)) return 'bitcoin';
  if (/\b(saving|savings|emergency|vault)\b/.test(n)) return 'savings';
  if (/\b(rent|mortgage|hoa|utilities|utility|electric|insurance)\b/.test(n) || /car payment/.test(n)) return 'ach';
  if (/\b(subscription|subscriptions|restaurant|restaurants|entertainment|streaming)\b/.test(n)) return 'credit';
  if (/\b(groceries|grocery|gas|coffee)\b/.test(n)) return 'cash';
  return undefined;
}

export interface StarterPaymentRow {
  bucketId: string;
  bucketName: string;
  lineItemId: string;
  name: string;
  /** Stored choice, or a suggestion when the line has none yet. */
  method?: PlannedPaymentMethod;
}

/** Expense line items for the first-run "how will you pay" step. */
export function starterPaymentChoices(buckets: Bucket[]): StarterPaymentRow[] {
  const rows: StarterPaymentRow[] = [];
  for (const bucket of buckets) {
    if (bucket.isIncome) continue;
    const items = [...(bucket.lineItems || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    for (const item of items) {
      rows.push({
        bucketId: bucket.id,
        bucketName: bucket.name,
        lineItemId: item.id,
        name: item.name,
        method: readPlannedMethod(item.plannedPaymentMethod) ?? suggestPlannedMethod(item.name),
      });
    }
  }
  return rows;
}

/** Apply a partial line-item edit. Clearing the plan removes the key entirely. */
export function patchLineItem(item: LineItem, updates: Partial<LineItem>): LineItem {
  const next: LineItem = { ...item, ...updates };
  if (Object.prototype.hasOwnProperty.call(updates, 'plannedPaymentMethod') && updates.plannedPaymentMethod == null) {
    delete next.plannedPaymentMethod;
  }
  return next;
}

export interface TransactionMethodOption {
  value: string;
  label: string;
  method?: PlannedPaymentMethod;
  /** True for a household's older free-text methods, kept so they stay selectable. */
  custom: boolean;
}

/**
 * Transaction picker choices: the five groups, then any saved free-text
 * methods that are not already one of those labels.
 */
export function transactionMethodOptions(customMethods: string[] | undefined): TransactionMethodOption[] {
  const options: TransactionMethodOption[] = PLANNED_PAYMENT_METHODS.map((method) => ({
    value: method.storedValue,
    label: method.label,
    method: method.id,
    custom: false,
  }));
  const seen = new Set(options.map((option) => option.value.toLowerCase()));
  for (const method of customMethods || []) {
    const trimmed = method.trim();
    if (!trimmed || seen.has(trimmed.toLowerCase())) continue;
    seen.add(trimmed.toLowerCase());
    const group = resolvePaymentGroup(trimmed);
    options.push({
      value: trimmed,
      label: trimmed,
      method: group ?? undefined,
      custom: true,
    });
  }
  return options;
}

export interface PaymentMethodSlice {
  id: PlannedPaymentMethod | 'unset';
  label: string;
  emoji: string;
  color: string;
  plannedUsd: number;
  /** Logged against this method. For Savings this is money set aside, not spent. */
  spentUsd: number;
  remainingUsd: number;
  isOver: boolean;
  isSavings: boolean;
}

/**
 * Planned allocation is the sum of expense line items tagged with that method.
 * Logged amount is the sum of expense transactions whose payment method maps
 * to that group — including older free-text values. Income is left out.
 * Savings is included: a transfer logged with that method fills the slice.
 * Line items and transactions with no method (or an unmapped legacy method)
 * land in Not set.
 */
export function derivePaymentMethodBreakdown(budget: MonthlyBudget, btcPrice: number): PaymentMethodSlice[] {
  const ids: Array<PlannedPaymentMethod | 'unset'> = [
    ...PLANNED_PAYMENT_METHODS.map((method) => method.id),
    'unset',
  ];
  const planned = new Map(ids.map((id) => [id, 0]));
  const spent = new Map(ids.map((id) => [id, 0]));

  for (const bucket of budget.buckets || []) {
    if (bucket.isIncome) continue;
    for (const item of bucket.lineItems || []) {
      const group = readPlannedMethod(item.plannedPaymentMethod) ?? 'unset';
      planned.set(group, (planned.get(group) || 0) + lineItemBudgetedUsd(item, btcPrice));
    }
  }

  for (const tx of budget.transactions || []) {
    if (tx.isIncome) continue;
    const group = resolvePaymentGroup(tx.paymentMethod) ?? 'unset';
    spent.set(group, (spent.get(group) || 0) + transactionUsd(tx, btcPrice));
  }

  return ids.flatMap((id) => {
    const plannedUsd = roundUsd(planned.get(id) || 0);
    const spentUsd = roundUsd(spent.get(id) || 0);
    if (plannedUsd <= 0 && spentUsd <= 0) return [];
    const meta = id === 'unset' ? UNSET_PAYMENT : methodById(id);
    const remainingUsd = roundUsd(plannedUsd - spentUsd);
    return [{
      id,
      label: meta.label,
      emoji: meta.emoji,
      color: meta.color,
      plannedUsd,
      spentUsd,
      remainingUsd,
      isOver: remainingUsd < -0.001 || (plannedUsd <= 0 && spentUsd > 0),
      isSavings: id === 'savings',
    }];
  });
}

export interface PaymentGaugeSegment {
  id: string;
  label: string;
  color: string;
  /** Arc weight. This is the planned amount, so an overage does not stretch the slice. */
  value: number;
  /** Logged / planned. Above 1 means over plan; the gauge paints it full. */
  fill: number;
}

export function paymentGaugeModel(slices: PaymentMethodSlice[]): {
  totalPlannedUsd: number;
  totalLoggedUsd: number;
  segments: PaymentGaugeSegment[];
} {
  const totalPlannedUsd = roundUsd(slices.reduce((sum, slice) => sum + slice.plannedUsd, 0));
  const totalLoggedUsd = roundUsd(slices.reduce((sum, slice) => sum + slice.spentUsd, 0));
  const segments = slices
    .filter((slice) => (totalPlannedUsd > 0 ? slice.plannedUsd : slice.spentUsd) > 0)
    .map((slice) => ({
      id: slice.id,
      label: slice.label,
      color: slice.color,
      value: totalPlannedUsd > 0 ? slice.plannedUsd : slice.spentUsd,
      fill: slice.plannedUsd > 0 ? slice.spentUsd / slice.plannedUsd : 1,
    }));
  return { totalPlannedUsd, totalLoggedUsd, segments };
}

/** Names that mean the method itself, not a specific card or account. */
const GENERIC_METHOD_NAMES = new Set<string>([
  'none',
  'no payment method',
  'cash',
  'debit',
  'debit card',
  'credit card',
  'btc',
  'bank',
  'checking',
  ...PLANNED_PAYMENT_METHODS.flatMap((method) => [
    method.id,
    method.label.toLowerCase(),
    method.storedValue.toLowerCase(),
  ]),
]);

/**
 * The specific card or account for a transaction.
 * An explicit paymentAccount wins. Otherwise a legacy free-text method such as
 * "Citi Credit Card" or "Visa" is the name. Canonical labels stay unnamed.
 */
export function accountNameForTransaction(tx: Pick<Transaction, 'paymentMethod' | 'paymentAccount'>): string | undefined {
  const explicit = tx.paymentAccount?.trim();
  if (explicit) return explicit;
  const method = tx.paymentMethod?.trim();
  if (!method || GENERIC_METHOD_NAMES.has(method.toLowerCase())) return undefined;
  return method;
}

export interface MethodTransactionRow {
  id: string;
  date: string;
  description: string;
  category: string;
  amountUsd: number;
  /** Stored payment-method text. Empty when the transaction has none. */
  methodName: string;
  accountName?: string;
}

function categoryLabel(budget: MonthlyBudget, tx: Transaction): string {
  const labelFor = (bucketId: string, lineItemId: string) => {
    const bucket = (budget.buckets || []).find((item) => item.id === bucketId);
    const line = bucket?.lineItems.find((item) => item.id === lineItemId);
    if (bucket && line) return `${bucket.name} · ${line.name}`;
    return line?.name || bucket?.name || 'Unassigned';
  };
  const assignments = getTransactionAssignments(tx);
  if (assignments.length === 0) return 'Unassigned';
  if (assignments.length === 1) return labelFor(assignments[0].bucketId, assignments[0].lineItemId);
  return assignments.map((item) => labelFor(item.bucketId, item.lineItemId)).join(', ');
}

/** Expense transactions whose payment method maps to this group, newest first. */
export function transactionsForPaymentMethod(
  budget: MonthlyBudget,
  methodId: PlannedPaymentMethod | 'unset',
  btcPrice: number,
): MethodTransactionRow[] {
  return (budget.transactions || [])
    .filter((tx) => !tx.isIncome && (resolvePaymentGroup(tx.paymentMethod) ?? 'unset') === methodId)
    .map((tx) => ({
      id: tx.id,
      date: tx.date || '',
      description: tx.description?.trim() || 'No description',
      category: categoryLabel(budget, tx),
      amountUsd: transactionUsd(tx, btcPrice),
      methodName: tx.paymentMethod?.trim() || '',
      accountName: accountNameForTransaction(tx),
    }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export const UNSPECIFIED_CARD = 'Unspecified card';

/** Credit charges grouped by card or account name. */
export function creditCardTotals(
  rows: Array<Pick<MethodTransactionRow, 'accountName' | 'amountUsd'>>,
): Array<{ name: string; loggedUsd: number }> {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const name = row.accountName || UNSPECIFIED_CARD;
    totals.set(name, (totals.get(name) || 0) + row.amountUsd);
  }
  return [...totals.entries()]
    .map(([name, loggedUsd]) => ({ name, loggedUsd: roundUsd(loggedUsd) }))
    .sort((a, b) => b.loggedUsd - a.loggedUsd || a.name.localeCompare(b.name));
}
