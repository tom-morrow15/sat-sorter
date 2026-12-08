import { describe, expect, it } from 'vitest';
import { partnerTransferCounts, presentNavSync } from './navSync';

describe('presentNavSync', () => {
  it('stays on Synced when nothing is moving', () => {
    expect(presentNavSync({
      state: 'synced',
      text: 'Synced',
      progress: null,
      partner: null,
    })).toEqual({ state: 'synced', label: 'Synced', spinning: false, fraction: null });
  });

  it('counts an in-progress backup on the nav icon', () => {
    expect(presentNavSync({
      state: 'pending',
      text: '8 pending',
      progress: { done: 3, total: 8 },
      partner: null,
    })).toEqual({ state: 'pending', label: 'Syncing 3/8', spinning: true, fraction: 3 / 8 });
  });

  it('counts a partner transfer when the personal backup is already quiet', () => {
    expect(presentNavSync({
      state: 'synced',
      text: 'Synced',
      progress: null,
      partner: { done: 7, total: 8 },
    }).label).toBe('Syncing 7/8');
  });

  it('keeps Error, Offline, and N pending when no count is running', () => {
    expect(presentNavSync({ state: 'error', text: 'Error', progress: null, partner: null }).label).toBe('Error');
    expect(presentNavSync({ state: 'offline', text: 'Offline', progress: null, partner: null }).label).toBe('Offline');
    expect(presentNavSync({ state: 'pending', text: '2 pending', progress: null, partner: null }).label).toBe('2 pending');
  });
});

describe('partnerTransferCounts', () => {
  it('ignores a finished or absent share', () => {
    expect(partnerTransferCounts(null)).toBeNull();
    expect(partnerTransferCounts({ status: 'accepted', role: 'owner', expectedMonths: 8, sentMonths: 8 })).toBeNull();
  });

  it('reports months still leaving this phone', () => {
    expect(partnerTransferCounts({ status: 'accepted', role: 'owner', expectedMonths: 8, sentMonths: 0 })).toEqual({ done: 0, total: 8 });
  });
});
