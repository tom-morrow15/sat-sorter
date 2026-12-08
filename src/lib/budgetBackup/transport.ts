import { NRelay1, type NostrEvent, type NostrFilter } from '@nostrify/nostrify';
import { mapRelayUrl } from '@/lib/devRelayProxy';

function relayFor(url: string): NRelay1 {
  return new NRelay1(mapRelayUrl(url), { backoff: false });
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for the relay')), timeoutMs);
    work.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Publish one signed event. Resolving means the relay sent OK true. */
export async function publishToRelay(
  url: string,
  event: NostrEvent,
  timeoutMs: number,
): Promise<{ ok: boolean; message?: string }> {
  const relay = relayFor(url);
  try {
    await withTimeout(
      relay.event(event, { signal: AbortSignal.timeout(timeoutMs) }),
      timeoutMs,
    );
    return { ok: true, message: 'accepted' };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Relay did not accept the event';
    return { ok: false, message };
  } finally {
    await relay.close().catch(() => undefined);
  }
}

/**
 * Read until EOSE (or CLOSED). A timeout after some events still returns
 * those events. A timeout with nothing throws so the caller can wait longer.
 */
export async function queryRelay(
  url: string,
  filters: NostrFilter[],
  timeoutMs: number,
): Promise<NostrEvent[]> {
  const relay = relayFor(url);
  const events: NostrEvent[] = [];
  const signal = AbortSignal.timeout(timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fail = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out waiting for the relay')), timeoutMs);
  });
  fail.catch(() => undefined);
  try {
    const iterator = relay.req(filters, { signal })[Symbol.asyncIterator]();
    while (true) {
      const next = await Promise.race([iterator.next(), fail]);
      if (next.done) break;
      const msg = next.value;
      if (msg[0] === 'EVENT') events.push(msg[2]);
      else if (msg[0] === 'EOSE' || msg[0] === 'CLOSED') break;
    }
    return events;
  } catch (error) {
    if (events.length > 0) return events;
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    await relay.close().catch(() => undefined);
  }
}
