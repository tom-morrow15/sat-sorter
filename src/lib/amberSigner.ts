import type { NostrEvent, NostrSigner } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';
import { getEventHash } from 'nostr-tools/pure';
import type { Permission } from 'nostr-signer-capacitor-plugin';

/** Amber's application id. Other NIP-55 signers can be selected at login. */
export const AMBER_PACKAGE = 'com.greenart7c3.nostrsigner';

const AMBER_PERMISSIONS: Permission[] = [
  { type: 'get_public_key', checked: true },
  { type: 'sign_event', checked: true },
  { type: 'nip44_encrypt', checked: true },
  { type: 'nip44_decrypt', checked: true },
  { type: 'nip04_encrypt', checked: true },
  { type: 'nip04_decrypt', checked: true },
];

type SignerPlugin = typeof import('nostr-signer-capacitor-plugin').NostrSignerPlugin;

async function plugin(): Promise<SignerPlugin> {
  const mod = await import('nostr-signer-capacitor-plugin');
  return mod.NostrSignerPlugin;
}

function callId(): string {
  return crypto.randomUUID();
}

export function pubkeyToHex(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('npub1')) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type !== 'npub') {
      throw new Error('Amber did not return a public key');
    }
    return decoded.data;
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return trimmed.toLowerCase();
  throw new Error('Amber did not return a public key');
}

export interface AmberLoginResult {
  pubkey: string;
  packageName: string;
}

/**
 * Ask an installed NIP-55 signer (Amber first) for the user's public key.
 * The secret stays in that app. Permissions are requested up front so later
 * budget encryption can be remembered inside Amber.
 */
export async function loginWithAmber(): Promise<AmberLoginResult> {
  const signer = await plugin();
  const { apps } = await signer.getInstalledSignerApps();
  const chosen = apps.find((app) => app.packageName === AMBER_PACKAGE) ?? apps[0];
  if (!chosen) {
    throw new Error('Amber is not installed. Install it from Zapstore, or paste a key or bunker URI instead.');
  }

  await signer.setPackageName(chosen.packageName);
  const { npub, package: returnedPackage } = await signer.getPublicKey(chosen.packageName, AMBER_PERMISSIONS);
  if (!npub) {
    throw new Error('Amber did not return a public key');
  }

  return {
    pubkey: pubkeyToHex(npub),
    packageName: returnedPackage || chosen.packageName,
  };
}

/** NIP-07 shaped signer that forwards every operation to the Android signer app. */
export class AmberSigner implements NostrSigner {
  constructor(
    private readonly pubkey: string,
    private readonly packageName: string,
  ) {}

  async getPublicKey(): Promise<string> {
    return this.pubkey;
  }

  async signEvent(event: Omit<NostrEvent, 'id' | 'pubkey' | 'sig'>): Promise<NostrEvent> {
    const draft = {
      kind: event.kind,
      created_at: event.created_at,
      tags: event.tags,
      content: event.content,
      pubkey: this.pubkey,
    };
    const id = getEventHash(draft);
    const npub = nip19.npubEncode(this.pubkey);
    const signer = await plugin();
    await signer.setPackageName(this.packageName);
    const signed = await signer.signEvent(this.packageName, JSON.stringify(draft), id, npub);
    return parseSignedEvent(signed.event, { ...draft, id, sig: signed.signature });
  }

  readonly nip04 = {
    encrypt: (pubkey: string, plaintext: string) => this.encrypt('nip04', pubkey, plaintext),
    decrypt: (pubkey: string, ciphertext: string) => this.decrypt('nip04', pubkey, ciphertext),
  };

  readonly nip44 = {
    encrypt: (pubkey: string, plaintext: string) => this.encrypt('nip44', pubkey, plaintext),
    decrypt: (pubkey: string, ciphertext: string) => this.decrypt('nip44', pubkey, ciphertext),
  };

  private async encrypt(scheme: 'nip04' | 'nip44', pubkey: string, plaintext: string): Promise<string> {
    const signer = await plugin();
    await signer.setPackageName(this.packageName);
    const npub = nip19.npubEncode(this.pubkey);
    const id = callId();
    const result = scheme === 'nip44'
      ? await signer.nip44Encrypt(this.packageName, plaintext, id, pubkey, npub)
      : await signer.nip04Encrypt(this.packageName, plaintext, id, pubkey, npub);
    if (!result.result) throw new Error('Amber did not return ciphertext');
    return result.result;
  }

  private async decrypt(scheme: 'nip04' | 'nip44', pubkey: string, ciphertext: string): Promise<string> {
    const signer = await plugin();
    await signer.setPackageName(this.packageName);
    const npub = nip19.npubEncode(this.pubkey);
    const id = callId();
    const result = scheme === 'nip44'
      ? await signer.nip44Decrypt(this.packageName, ciphertext, id, pubkey, npub)
      : await signer.nip04Decrypt(this.packageName, ciphertext, id, pubkey, npub);
    if (!result.result) throw new Error('Amber did not return plaintext');
    return result.result;
  }
}

function parseSignedEvent(
  eventJson: string | null | undefined,
  fallback: NostrEvent,
): NostrEvent {
  if (eventJson) {
    try {
      const parsed = JSON.parse(eventJson) as NostrEvent;
      if (parsed && typeof parsed.sig === 'string' && typeof parsed.id === 'string') {
        return parsed;
      }
    } catch {
      // Fall through to the signature Amber returned beside the event JSON.
    }
  }
  if (!fallback.sig) {
    throw new Error('Amber did not return a signature');
  }
  return fallback;
}
