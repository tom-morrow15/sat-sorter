/** Relay URL rules shared by settings, CSP, and the backup queue. */

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export function isLoopbackRelayUrl(url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * wss is allowed anywhere. Cleartext ws is only allowed back to this device
 * (Citrine and Nostr Vault). A home or Tailscale relay has to use wss.
 */
export function isAllowedRelayUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname) return false;
    if (parsed.protocol === 'wss:') return true;
    if (parsed.protocol === 'ws:') return isLoopbackHost(parsed.hostname);
    return false;
  } catch {
    return false;
  }
}

export function canonicalRelayKey(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${path}`;
  } catch {
    return url.replace(/\/+$/, '');
  }
}

/** Turn a typed address into a websocket URL. Loopback without a scheme stays ws. */
export function normalizeRelayInput(raw: string): string {
  let url = raw.trim();
  if (/^http:\/\//i.test(url)) url = `ws://${url.slice('http://'.length)}`;
  else if (/^https:\/\//i.test(url)) url = `wss://${url.slice('https://'.length)}`;

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const hostport = url.split('/')[0] ?? url;
    const host = hostport.startsWith('[')
      ? hostport.slice(1, hostport.indexOf(']'))
      : hostport.split(':')[0] ?? hostport;
    url = `${isLoopbackHost(host) ? 'ws' : 'wss'}://${url}`;
  }

  return new URL(url).toString();
}
