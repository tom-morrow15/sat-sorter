import { nip19, nip44 } from 'nostr-tools';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import type { NostrFilter } from '@nostrify/nostrify';
import { signerWrapDTag } from '@/lib/budgetBackup/dTags';
import { BUDGET_KIND, buildPrivateBudgetDraft } from '@/lib/budgetBackup/protocol';
import type { BackupSigner } from '@/lib/budgetBackup/session';
import { loadSyncDb, openPayload, saveSyncMeta, sealPayload } from '@/lib/budgetBackup/store';
import type { SyncRelay } from '@/lib/budgetBackup/rules';
import { isPublishConfirmed } from '@/lib/budgetBackup/rules';
import { publishToRelay, queryRelay } from '@/lib/budgetBackup/transport';

let secretKey: Uint8Array | undefined;

/** Held only in memory for an nsec login. Never written to disk or a relay. */
export function setBackupSecretKey(key: Uint8Array | undefined): void {
  secretKey = key;
}

/** Remember an nsec login's secret for local derivation. Other login types clear it. */
export function rememberLoginSecret(login: { type: string; data?: unknown } | undefined): void {
  const nsec = login?.type === 'nsec' && login.data && typeof login.data === 'object'
    ? (login.data as { nsec?: unknown }).nsec
    : undefined;
  if (typeof nsec !== 'string') {
    secretKey = undefined;
    return;
  }
  try {
    const decoded = nip19.decode(nsec);
    secretKey = decoded.type === 'nsec' ? decoded.data : undefined;
  } catch {
    secretKey = undefined;
  }
}

function conversationKeyFromSecret(pubkey: string): Uint8Array | undefined {
  if (!secretKey) return undefined;
  return nip44.v2.utils.getConversationKey(secretKey, pubkey);
}

type ConversationKeySigner = BackupSigner & {
  nip44: BackupSigner['nip44'] & {
    getConversationKey?: (pubkey: string) => Promise<string | Uint8Array>;
  };
};

async function conversationKeyFromSigner(pubkey: string, signer: BackupSigner): Promise<Uint8Array | undefined> {
  const getKey = (signer as ConversationKeySigner).nip44.getConversationKey;
  if (!getKey) return undefined;
  const value = await getKey.call(signer.nip44, pubkey);
  const bytes = typeof value === 'string' ? hexToBytes(value) : value;
  if (bytes.length !== 32) throw new Error('Signer returned an unexpected conversation key');
  return bytes;
}

async function readWrappedKey(
  pubkey: string,
  signer: BackupSigner,
  relays: SyncRelay[],
): Promise<Uint8Array | undefined> {
  const urls = [...new Set(relays.map((relay) => relay.url))];
  if (urls.length === 0) return undefined;
  const filter: NostrFilter = {
    kinds: [BUDGET_KIND],
    authors: [pubkey],
    '#d': [signerWrapDTag(pubkey)],
    limit: 4,
  };
  const found = (await Promise.all(urls.map(async (url) => {
    try {
      return await queryRelay(url, [filter], 12_000);
    } catch {
      return [];
    }
  }))).flat();
  const newest = found.sort((a, b) => b.created_at - a.created_at)[0];
  if (!newest) return undefined;
  try {
    const plaintext = await signer.nip44.decrypt(pubkey, newest.content);
    if (!/^[0-9a-f]{64}$/.test(plaintext)) return undefined;
    return hexToBytes(plaintext);
  } catch {
    console.warn('[budget-backup] could not read the backup key');
    return undefined;
  }
}

async function publishWrappedKey(
  pubkey: string,
  signer: BackupSigner,
  relays: SyncRelay[],
  conversationKey: Uint8Array,
): Promise<boolean> {
  const ciphertext = await signer.nip44.encrypt(pubkey, bytesToHex(conversationKey));
  const draft = buildPrivateBudgetDraft(signerWrapDTag(pubkey), ciphertext, Math.floor(Date.now() / 1000));
  const event = await signer.signEvent(draft);
  const acks = await Promise.all(relays.filter((relay) => relay.write).map(async (relay) => {
    const result = await publishToRelay(relay.url, event, 12_000);
    return { url: relay.url, ok: result.ok, private: relay.private };
  }));
  return isPublishConfirmed(acks);
}

/**
 * Conversation key used as the HMAC key for backup addresses.
 *
 * Secret-key logins compute the NIP-44 self conversation key locally.
 * NIP-07, Amber, and NIP-46 use `nip44.getConversationKey` when the signer has it.
 * Otherwise they read one self-encrypted event (a single decrypt) whose address
 * is sha256(pubkey || label), or create that event once (a single encrypt) and
 * store the key with the device encryption. Later saves do not call the signer again.
 */
export async function obtainTagKey(
  pubkey: string,
  signer: BackupSigner,
  relays: SyncRelay[] = [],
): Promise<Uint8Array> {
  const loaded = await loadSyncDb(pubkey);
  if (typeof loaded.meta.tagKeySeal === 'string') {
    const opened = openPayload(loaded.meta.tagKeySeal);
    if (typeof opened === 'string' && /^[0-9a-f]{64}$/.test(opened)) {
      const cached = hexToBytes(opened);
      if (loaded.meta.wrapPublished || !relays.some((relay) => relay.write)) return cached;
      try {
        const published = await publishWrappedKey(pubkey, signer, relays, cached);
        if (published) await saveSyncMeta({ ...loaded.meta, pubkey, wrapPublished: true });
      } catch {
        console.warn('[budget-backup] could not store the backup key for other devices');
      }
      return cached;
    }
  }

  const local = conversationKeyFromSecret(pubkey) ?? await conversationKeyFromSigner(pubkey, signer);
  const wrapped = relays.length > 0 ? await readWrappedKey(pubkey, signer, relays) : undefined;
  // A key already published for this account wins, so a signer-only device
  // and a secret-key device stay on the same addresses.
  const conversationKey = wrapped ?? local ?? crypto.getRandomValues(new Uint8Array(32));

  const tagKeySeal = sealPayload(bytesToHex(conversationKey));
  let wrapPublished = loaded.meta.wrapPublished === true || wrapped != null;
  if (!wrapPublished && relays.some((relay) => relay.write)) {
    try {
      wrapPublished = await publishWrappedKey(pubkey, signer, relays, conversationKey);
    } catch {
      console.warn('[budget-backup] could not store the backup key for other devices');
      wrapPublished = false;
    }
  }
  await saveSyncMeta({ ...loaded.meta, pubkey, tagKeySeal, wrapPublished });
  return conversationKey;
}
