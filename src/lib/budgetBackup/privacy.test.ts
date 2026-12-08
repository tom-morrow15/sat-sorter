import { describe, expect, it } from 'vitest';
import { initSecureStorage } from '@/lib/secureStorage';
import { buildPrivateBudgetDraft } from '@/lib/budgetBackup/protocol';
import { openPayload, sealPayload } from '@/lib/budgetBackup/store';

const month = {
  id: 'm',
  month: '2026-12',
  buckets: [{ id: 'b', name: 'Housing', color: '#888', icon: 'home', isIncome: false, order: 0, lineItems: [] }],
  transactions: [{
    id: 't',
    description: 'Rent',
    amount: 2500,
    isIncome: false,
    date: '2026-12-01',
    bucketId: 'b',
    lineItemId: null,
  }],
  updatedAt: 20,
};

describe('budget privacy', () => {
  it('refuses to publish plaintext or put amounts in tags', () => {
    expect(() => buildPrivateBudgetDraft('2026-12', JSON.stringify(month), 1)).toThrow(/unencrypted/);
    const opaque = 'ab'.repeat(32);
    expect(() => buildPrivateBudgetDraft('sat-sorter/budget-data/2026-12', 'AgT3notJsonCiphertext==', 1)).toThrow(/readable/);
    const draft = buildPrivateBudgetDraft(opaque, 'AgT3notJsonCiphertext==', 1_700_000_000);
    expect(draft.kind).toBe(30078);
    expect(draft.content.startsWith('{')).toBe(false);
    expect(draft.content).not.toContain('2500');
    expect(draft.content).not.toContain('Rent');
    expect(draft.tags.map((tag) => tag[0])).toEqual(['d']);
    expect(draft.tags.flat().join(' ')).not.toContain('2500');
    expect(draft.tags.flat().join(' ')).not.toContain('Rent');
    expect(draft.tags.flat().join(' ')).not.toContain('sat-sorter');
    expect(draft.tags.find((tag) => tag[0] === 'd')?.[1]).toBe(opaque);
  });

  it('seals the queue record with the same device encryption and round-trips it', async () => {
    await initSecureStorage();
    const sealed = sealPayload(month);
    expect(sealed.startsWith('enc:v1:')).toBe(true);
    expect(sealed).not.toContain('2500');
    expect(sealed).not.toContain('Rent');
    expect(sealed).not.toContain('Housing');
    expect(openPayload(sealed)).toEqual(month);
    expect(openPayload(month)).toBeUndefined();
    expect(openPayload('{"amount":2500}')).toBeUndefined();
  });
});
