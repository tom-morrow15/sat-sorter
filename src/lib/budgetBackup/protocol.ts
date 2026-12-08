import type { BudgetState, MonthlyBudget } from '@/lib/budgetTypes';

export const BUDGET_KIND = 30078;
export const APP_IDENTIFIER = 'sat-sorter/budget-data';
export const MONTH_DTAG_PREFIX = 'sat-sorter/budget-data/';
export const MANIFEST_KEY = '__manifest__';

/** Citrine's default local relay. Nostr Vault picks its own port. */
export const CITRINE_RELAY_URL = 'ws://127.0.0.1:4869';

export interface BudgetManifestV2 {
  version: 2;
  currentMonth: string;
  currency: 'sats' | 'usd';
  months: string[];
  partners?: BudgetState['partners'];
  templates?: BudgetState['templates'];
  paymentMethods?: string[];
  userRole?: BudgetState['userRole'];
  defaultTemplateId?: string;
}

export function monthDTag(month: string): string {
  return `${MONTH_DTAG_PREFIX}${month}`;
}

export function dTagForKey(key: string): string {
  return key === MANIFEST_KEY ? APP_IDENTIFIER : monthDTag(key);
}

export function keyForDTag(dTag: string): string | null {
  if (dTag === APP_IDENTIFIER) return MANIFEST_KEY;
  if (dTag.startsWith(MONTH_DTAG_PREFIX)) return dTag.slice(MONTH_DTAG_PREFIX.length);
  return null;
}

export function manifestFromState(state: BudgetState): BudgetManifestV2 {
  return {
    version: 2,
    currentMonth: state.currentMonth,
    currency: state.currency === 'usd' ? 'usd' : 'sats',
    months: state.budgets.map((month) => month.month).sort(),
    partners: state.partners || [],
    templates: state.templates || [],
    paymentMethods: state.paymentMethods || [],
    userRole: state.userRole,
    defaultTemplateId: state.defaultTemplateId,
  };
}

export function payloadForKey(state: BudgetState, key: string): MonthlyBudget | BudgetManifestV2 | null {
  if (key === MANIFEST_KEY) return manifestFromState(state);
  return state.budgets.find((month) => month.month === key) ?? null;
}

/**
 * The only event shape we publish for a budget. `content` must already be
 * NIP-44 ciphertext addressed to the owner's own pubkey. The only tag is an
 * opaque `d` value: no alt tag, no client tag, no month, no app name.
 */
export function buildPrivateBudgetDraft(
  dTag: string,
  ciphertext: string,
  createdAt: number,
): { kind: number; content: string; tags: string[][]; created_at: number } {
  const trimmed = ciphertext.trim();
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    throw new Error('Refusing to publish an unencrypted budget');
  }
  if (!/^[0-9a-f]{64}$/.test(dTag)) {
    throw new Error('Refusing to publish a readable backup address');
  }
  return {
    kind: BUDGET_KIND,
    content: trimmed,
    tags: [['d', dTag]],
    created_at: createdAt,
  };
}

/** NIP-09 deletion for one legacy event. The readable d-tag is not repeated. */
export function buildLegacyDeletionDraft(
  eventId: string,
  createdAt: number,
): { kind: number; content: string; tags: string[][]; created_at: number } {
  if (!/^[0-9a-f]{64}$/.test(eventId)) throw new Error('Refusing to publish a deletion without an event id');
  return {
    kind: 5,
    content: '',
    tags: [['e', eventId], ['k', String(BUDGET_KIND)]],
    created_at: createdAt,
  };
}
