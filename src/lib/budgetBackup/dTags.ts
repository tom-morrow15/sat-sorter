import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { APP_IDENTIFIER, MANIFEST_KEY, MONTH_DTAG_PREFIX } from '@/lib/budgetBackup/protocol';

/**
 * Backup `d` tags are HMAC-SHA256(conversationKey, logicalName).
 * `conversationKey` is the NIP-44 v2 key for the account with itself:
 * HKDF-Extract(ECDH(secret, own pubkey), "nip44-v2"). It is 32 bytes and
 * deterministic. Outsiders who only know the pubkey cannot compute it.
 *
 * The logical name (`sat-sorter/budget-data` or `sat-sorter/budget-data/YYYY-MM`)
 * is only an input to the HMAC. It is not written on the event.
 */
export function logicalNameForKey(key: string): string {
  return key === MANIFEST_KEY ? APP_IDENTIFIER : `${MONTH_DTAG_PREFIX}${key}`;
}

export function isLegacyDTag(dTag: string): boolean {
  return dTag === APP_IDENTIFIER || dTag.startsWith(MONTH_DTAG_PREFIX);
}

export function opaqueDTag(conversationKey: Uint8Array, logicalName: string): string {
  return bytesToHex(hmac(sha256, conversationKey, utf8ToBytes(logicalName)));
}

export function opaqueDTagForKey(conversationKey: Uint8Array, key: string): string {
  return opaqueDTag(conversationKey, logicalNameForKey(key));
}

/**
 * Address of the one event that carries the conversation key, NIP-44 encrypted
 * to the account, for signers that cannot run ECDH themselves (NIP-07, Amber, NIP-46).
 * It is sha256(pubkey || label). Someone who knows this spec can test whether
 * that event exists. Month addresses still cannot be listed or read from it.
 */
export function signerWrapDTag(pubkey: string): string {
  return bytesToHex(sha256(utf8ToBytes(`${pubkey}|sat-sorter-tag-key-v1`)));
}

export function resolveBackupDTag(
  dTag: string,
  conversationKey: Uint8Array | undefined,
  keys: string[],
): string | null {
  if (isLegacyDTag(dTag)) {
    if (dTag === APP_IDENTIFIER) return MANIFEST_KEY;
    const month = dTag.slice(MONTH_DTAG_PREFIX.length);
    return /^\d{4}-\d{2}$/.test(month) ? month : null;
  }
  if (!conversationKey || !/^[0-9a-f]{64}$/.test(dTag)) return null;
  for (const key of keys) {
    if (opaqueDTagForKey(conversationKey, key) === dTag) return key;
  }
  return null;
}

export function backupQueryTags(conversationKey: Uint8Array, keys: string[]): string[] {
  const tags = new Set<string>();
  for (const key of keys) {
    tags.add(opaqueDTagForKey(conversationKey, key));
    tags.add(logicalNameForKey(key));
  }
  return [...tags];
}
