import { describe, expect, it } from 'vitest';
import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { nip44 } from 'nostr-tools';
import {
  isLegacyDTag,
  logicalNameForKey,
  opaqueDTagForKey,
  resolveBackupDTag,
  signerWrapDTag,
} from '@/lib/budgetBackup/dTags';
import { buildLegacyDeletionDraft, MANIFEST_KEY } from '@/lib/budgetBackup/protocol';

describe('opaque backup addresses', () => {
  const secret = generateSecretKey();
  const pubkey = getPublicKey(secret);
  const conversationKey = nip44.v2.utils.getConversationKey(secret, pubkey);

  it('is deterministic for the same key and differs by month', () => {
    const again = nip44.v2.utils.getConversationKey(secret, pubkey);
    expect(opaqueDTagForKey(again, '2026-12')).toBe(opaqueDTagForKey(conversationKey, '2026-12'));
    expect(opaqueDTagForKey(conversationKey, '2026-12')).not.toBe(opaqueDTagForKey(conversationKey, '2026-11'));
    expect(opaqueDTagForKey(conversationKey, MANIFEST_KEY)).not.toBe(opaqueDTagForKey(conversationKey, '2026-12'));
    const otherSecret = generateSecretKey();
    const other = nip44.v2.utils.getConversationKey(otherSecret, getPublicKey(otherSecret));
    expect(opaqueDTagForKey(other, '2026-12')).not.toBe(opaqueDTagForKey(conversationKey, '2026-12'));
  });

  it('does not reveal the app name or the month', () => {
    for (const key of [MANIFEST_KEY, '2026-12']) {
      const tag = opaqueDTagForKey(conversationKey, key);
      expect(tag).toMatch(/^[0-9a-f]{64}$/);
      expect(tag).not.toContain('sat');
      expect(tag).not.toContain('-');
      expect(isLegacyDTag(tag)).toBe(false);
      expect(isLegacyDTag(logicalNameForKey(key))).toBe(true);
    }
    const wrap = signerWrapDTag(pubkey);
    expect(wrap).toMatch(/^[0-9a-f]{64}$/);
    expect(wrap).not.toContain('sat');
    expect(signerWrapDTag(pubkey)).toBe(wrap);
  });

  it('still resolves legacy readable d-tags and the new ones for this key', () => {
    const opaque = opaqueDTagForKey(conversationKey, '2026-12');
    expect(resolveBackupDTag('sat-sorter/budget-data/2026-12', conversationKey, ['2026-12'])).toBe('2026-12');
    expect(resolveBackupDTag('sat-sorter/budget-data', conversationKey, [MANIFEST_KEY])).toBe(MANIFEST_KEY);
    expect(resolveBackupDTag(opaque, conversationKey, ['2026-12', MANIFEST_KEY])).toBe('2026-12');
    expect(resolveBackupDTag(opaque, conversationKey, ['2026-11'])).toBeNull();
  });

  it('deletes a legacy event without repeating its address', () => {
    const eventId = 'cd'.repeat(32);
    const draft = buildLegacyDeletionDraft(eventId, 10);
    expect(draft.kind).toBe(5);
    expect(draft.content).toBe('');
    expect(draft.tags).toEqual([['e', eventId], ['k', '30078']]);
    expect(JSON.stringify(draft.tags)).not.toContain('sat-sorter');
    expect(JSON.stringify(draft.tags)).not.toContain('2026');
  });
});
