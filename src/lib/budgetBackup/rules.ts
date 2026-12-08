import type { BudgetState, MonthlyBudget } from '@/lib/budgetTypes';
import { getCurrentMonth } from '@/lib/budgetTypes';
import { isLoopbackRelayUrl, canonicalRelayKey } from '@/lib/relayUrl';
import {
  type BudgetManifestV2,
  keyForDTag,
} from '@/lib/budgetBackup/protocol';

export interface RelayAck {
  url: string;
  ok: boolean;
  private: boolean;
  message?: string;
}

export interface SyncRelay {
  url: string;
  read: boolean;
  write: boolean;
  private: boolean;
}

export type JobStatus = 'pending' | 'confirmed' | 'error';

export interface PublishJob {
  id: string;
  pubkey: string;
  key: string;
  payloadHash: string;
  enqueuedAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: JobStatus;
  lastError?: string;
}

export interface JobDraft {
  pubkey: string;
  key: string;
  payloadHash: string;
}

export type SyncState = 'synced' | 'pending' | 'offline' | 'error';

export interface RemoteHead {
  key: string;
  payloadHash: string;
  updatedAt?: number;
  createdAt: number;
  /** The relay copy still uses a readable sat-sorter d-tag. */
  legacy?: boolean;
  legacyEventId?: string;
}

const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 15 * 60 * 1000;
const TIMEOUT_STEPS_MS = [12_000, 20_000, 30_000];

export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

export function payloadHash(value: unknown): string {
  const text = stableStringify(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** A month is confirmed when a private relay says OK, or at least two public relays do. */
export function isPublishConfirmed(acks: RelayAck[]): boolean {
  const accepted = acks.filter((ack) => ack.ok);
  if (accepted.some((ack) => ack.private)) return true;
  return accepted.filter((ack) => !ack.private).length >= 2;
}

export function confirmationFailure(acks: RelayAck[]): string {
  const accepted = acks.filter((ack) => ack.ok);
  const publics = accepted.filter((ack) => !ack.private).length;
  if (acks.length === 0) return 'No write relays are configured.';
  if (publics === 1 && !accepted.some((ack) => ack.private)) {
    return 'Only one public relay accepted the save. A private relay, or a second public relay, has to accept it too.';
  }
  const reason = acks.find((ack) => !ack.ok && ack.message)?.message;
  return reason || 'Relays did not accept the save.';
}

export function backoffDelayMs(attemptsAfterFailure: number): number {
  const steps = Math.max(0, attemptsAfterFailure - 1);
  const delay = BACKOFF_BASE_MS * 3 ** steps;
  return Math.min(delay, BACKOFF_CAP_MS);
}

export function timeoutSchedule(attempt: number): number {
  return TIMEOUT_STEPS_MS[Math.min(Math.max(attempt, 0), TIMEOUT_STEPS_MS.length - 1)] ?? 30_000;
}

export function jobId(pubkey: string, key: string): string {
  return `${pubkey}:${key}`;
}

export function upsertJob(jobs: PublishJob[], draft: JobDraft, now: number, force = false): PublishJob[] {
  const id = jobId(draft.pubkey, draft.key);
  const existing = jobs.find((job) => job.id === id);
  if (!force && existing && existing.payloadHash === draft.payloadHash) {
    if (existing.status === 'confirmed' || existing.status === 'pending') return jobs;
  }
  const next: PublishJob = {
    id,
    pubkey: draft.pubkey,
    key: draft.key,
    payloadHash: draft.payloadHash,
    enqueuedAt: now,
    attempts: 0,
    nextAttemptAt: now,
    status: 'pending',
  };
  return [...jobs.filter((job) => job.id !== id), next];
}

export function markAttempt(
  job: PublishJob,
  result: { confirmed: boolean; error?: string },
  now: number,
): PublishJob {
  if (result.confirmed) {
    return { ...job, status: 'confirmed', attempts: job.attempts + 1, lastError: undefined };
  }
  const attempts = job.attempts + 1;
  return {
    ...job,
    status: 'error',
    attempts,
    nextAttemptAt: now + backoffDelayMs(attempts),
    lastError: result.error || 'Not enough relays confirmed the save.',
  };
}

export function jobsReady(jobs: PublishJob[], now: number, online: boolean): PublishJob[] {
  if (!online) return [];
  return jobs
    .filter((job) => job.status !== 'confirmed' && job.nextAttemptAt <= now)
    .sort((a, b) => a.enqueuedAt - b.enqueuedAt);
}

/** Coming back online should try again now. Later failures still wait out the backoff. */
export function releaseForOnline(jobs: PublishJob[], now: number): PublishJob[] {
  return jobs.map((job) => (
    job.status === 'confirmed' ? job : { ...job, nextAttemptAt: Math.min(job.nextAttemptAt, now) }
  ));
}

export function describeSync(input: {
  loggedIn: boolean;
  canSync: boolean;
  online: boolean;
  pending: number;
  failed: number;
  publishing: boolean;
  unverified: number;
}): { state: SyncState; text: string } {
  if (!input.loggedIn || !input.canSync) {
    return { state: 'offline', text: 'Offline' };
  }
  const outstanding = input.pending + input.unverified;
  if (!input.online && (outstanding > 0 || input.failed > 0)) {
    return { state: 'offline', text: 'Offline' };
  }
  if (input.publishing || (input.pending > 0 && input.failed === 0)) {
    const count = Math.max(input.pending, 1);
    return { state: 'pending', text: `${count} pending` };
  }
  if (input.failed > 0) return { state: 'error', text: 'Error' };
  if (input.unverified > 0) return { state: 'pending', text: `${input.unverified} pending` };
  return { state: 'synced', text: 'Synced' };
}

export function localMonthWins(
  local: { updatedAt?: number },
  remoteCreatedAt: number,
  remoteUpdatedAt?: number,
): boolean {
  const remoteRevision = typeof remoteUpdatedAt === 'number' ? remoteUpdatedAt : remoteCreatedAt;
  if (typeof local.updatedAt === 'number') return local.updatedAt >= remoteRevision;
  // An undated copy on this phone is the one the owner has been using.
  // A relay timestamp alone is not a reason to replace it.
  return true;
}

export function chooseMonthForRestore<T extends { month: string; updatedAt?: number }>(
  local: T | undefined,
  remote: { data: T; createdAt: number } | undefined,
): { data: T; source: 'local' | 'remote' } | null {
  if (!local && remote) return { data: remote.data, source: 'remote' };
  if (local && !remote) return { data: local, source: 'local' };
  if (!local || !remote) return null;
  if (localMonthWins(local, remote.createdAt, remote.data.updatedAt)) {
    return { data: local, source: 'local' };
  }
  return { data: remote.data, source: 'remote' };
}

export function mergeMonthsNewest<T extends { month: string; updatedAt?: number }>(
  local: T[],
  incoming: T[],
): { months: T[]; changed: string[] } {
  const byMonth = new Map<string, T>();
  for (const month of local) byMonth.set(month.month, month);
  const changed: string[] = [];
  for (const month of incoming) {
    const existing = byMonth.get(month.month);
    if (!existing) {
      byMonth.set(month.month, month);
      changed.push(month.month);
      continue;
    }
    const localRevision = existing.updatedAt ?? -1;
    const incomingRevision = month.updatedAt ?? -1;
    if (incomingRevision > localRevision) {
      byMonth.set(month.month, month);
      changed.push(month.month);
    }
  }
  const months = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  return { months, changed };
}

export function missingMonths(expected: string[], received: Iterable<string>): string[] {
  const have = new Set(received);
  return expected.filter((month) => !have.has(month));
}

export interface TaggedEvent {
  id: string;
  created_at: number;
  tags: string[][];
  content: string;
}

export function newestByDTag<T extends TaggedEvent>(
  events: T[],
  resolve: (dTag: string) => string | null = keyForDTag,
): Map<string, T> {
  const chosen = new Map<string, T>();
  for (const event of events) {
    const tag = event.tags.find((item) => item[0] === 'd')?.[1];
    const key = tag ? resolve(tag) : null;
    if (!key) continue;
    const previous = chosen.get(key);
    if (
      !previous
      || event.created_at > previous.created_at
      || (event.created_at === previous.created_at && event.id > previous.id)
    ) {
      chosen.set(key, event);
    }
  }
  return chosen;
}

export function planReconcile(
  local: { key: string; payloadHash: string; updatedAt?: number }[],
  remote: Map<string, RemoteHead>,
  reachable: boolean,
): { enqueue: string[]; verified: string[] } {
  if (!reachable) {
    return { enqueue: local.map((item) => item.key), verified: [] };
  }
  const enqueue: string[] = [];
  const verified: string[] = [];
  for (const item of local) {
    const head = remote.get(item.key);
    if (!head) {
      enqueue.push(item.key);
      continue;
    }
    if (head.payloadHash === item.payloadHash && !head.legacy) {
      verified.push(item.key);
      continue;
    }
    if (head.legacy) {
      const remoteRevision = head.updatedAt ?? head.createdAt;
      if (head.payloadHash !== item.payloadHash && typeof item.updatedAt === 'number' && remoteRevision > item.updatedAt) {
        continue;
      }
      enqueue.push(item.key);
      continue;
    }
    const remoteRevision = head.updatedAt ?? head.createdAt;
    if (typeof item.updatedAt === 'number' && remoteRevision > item.updatedAt) {
      continue;
    }
    enqueue.push(item.key);
  }
  return { enqueue, verified };
}

export function buildSyncRelays(
  userRelays: { url: string; read: boolean; write: boolean; private?: boolean }[],
  shared: string[],
): { publish: SyncRelay[]; restore: SyncRelay[] } {
  const byKey = new Map<string, SyncRelay>();
  const add = (url: string, patch: Partial<SyncRelay>) => {
    if (!url) return;
    const key = canonicalRelayKey(url);
    const previous = byKey.get(key);
    const relay: SyncRelay = {
      url: previous?.url ?? url,
      read: Boolean(previous?.read || patch.read),
      write: Boolean(previous?.write || patch.write),
      private: Boolean(previous?.private || patch.private || isLoopbackRelayUrl(url)),
    };
    byKey.set(key, relay);
  };

  for (const relay of userRelays) add(relay.url, relay);
  for (const url of shared) add(url, { read: true, write: true, private: false });

  const all = [...byKey.values()];
  return {
    publish: all.filter((relay) => relay.write),
    restore: all.filter((relay) => relay.read || relay.write || relay.private),
  };
}

export async function runInSeries<T, R>(
  items: T[],
  worker: (item: T, index: number) => Promise<R>,
  onProgress?: (done: number, total: number) => void,
): Promise<R[]> {
  const results: R[] = [];
  for (let index = 0; index < items.length; index++) {
    results.push(await worker(items[index] as T, index));
    onProgress?.(index + 1, items.length);
  }
  return results;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

type QueryEvents = (url: string, dTags: string[], timeoutMs: number) => Promise<TaggedEvent[]>;

/**
 * Ask every relay, keep the newest event for each d-tag, then ask once more
 * for any tag that nobody returned.
 */
export async function collectEventsByTag(
  urls: string[],
  dTags: string[],
  query: QueryEvents,
  resolve: (dTag: string) => string | null = keyForDTag,
): Promise<{ byTag: Map<string, TaggedEvent>; missing: string[] }> {
  const expectedKeys = [...new Set(dTags.map((tag) => resolve(tag)).filter((key): key is string => !!key))];
  const found: TaggedEvent[] = [];

  const ask = async (tags: string[], attempt: number, relayUrls: string[]) => {
    const timeout = timeoutSchedule(attempt);
    const failed: string[] = [];
    for (const batch of chunk(tags, 12)) {
      const settled = await Promise.all(relayUrls.map(async (url) => {
        try {
          return { url, events: await query(url, batch, timeout), failed: false };
        } catch {
          console.warn('[budget-backup] relay query failed');
          return { url, events: [] as TaggedEvent[], failed: true };
        }
      }));
      for (const result of settled) {
        found.push(...result.events);
        if (result.failed) failed.push(result.url);
      }
    }
    return [...new Set(failed)];
  };

  // First wait is long enough for a healthy relay to send EOSE. A second pass
  // picks up a month the first pass missed. Relays that never answered get one
  // more, longer, chance after that.
  let missing = expectedKeys;
  if (urls.length > 0 && missing.length > 0) {
    await ask(dTags, 0, urls);
    missing = missingMonths(expectedKeys, newestByDTag(found, resolve).keys());
  }
  if (urls.length > 0 && missing.length > 0) {
    const failed = await ask(missing.flatMap((key) => dTags.filter((tag) => resolve(tag) === key)), 1, urls);
    missing = missingMonths(expectedKeys, newestByDTag(found, resolve).keys());
    if (missing.length > 0 && failed.length > 0) {
      await ask(missing.flatMap((key) => dTags.filter((tag) => resolve(tag) === key)), 2, failed);
      missing = missingMonths(expectedKeys, newestByDTag(found, resolve).keys());
    }
  }

  return { byTag: newestByDTag(found, resolve), missing };
}

export interface RestoredMonth {
  month: MonthlyBudget;
  createdAt: number;
  legacyEventId?: string;
}

export interface RestoredBudget {
  manifest: BudgetManifestV2 | null;
  months: RestoredMonth[];
  missingMonths: string[];
  legacy: BudgetState | null;
  manifestCreatedAt?: number;
  /** Set when the manifest event still uses a readable d-tag. */
  manifestLegacyEventId?: string;
  /** True when at least one relay answered, even if it had nothing. */
  reachable: boolean;
}

export function mergeRestoredBudget(local: BudgetState, restored: RestoredBudget): {
  state: BudgetState;
  applied: string[];
} {
  const remoteState = restored.legacy;
  const remoteMonths = new Map<string, RestoredMonth>();
  if (remoteState) {
    const createdAt = restored.manifestCreatedAt ?? 0;
    for (const month of remoteState.budgets || []) {
      remoteMonths.set(month.month, { month, createdAt });
    }
  }
  for (const month of restored.months) remoteMonths.set(month.month.month, month);

  const monthNames = new Set<string>([
    ...local.budgets.map((month) => month.month),
    ...remoteMonths.keys(),
  ]);
  const applied: string[] = [];
  const budgets: MonthlyBudget[] = [];
  for (const name of [...monthNames].sort()) {
    const localMonth = local.budgets.find((month) => month.month === name);
    const remoteMonth = remoteMonths.get(name);
    const chosen = chooseMonthForRestore(
      localMonth,
      remoteMonth ? { data: remoteMonth.month, createdAt: remoteMonth.createdAt } : undefined,
    );
    if (!chosen) continue;
    budgets.push(chosen.data);
    if (chosen.source === 'remote') applied.push(name);
  }

  const remoteTemplates = restored.manifest?.templates || remoteState?.templates || [];
  const templates = new Map<string, NonNullable<BudgetState['templates']>[number]>();
  for (const template of local.templates || []) templates.set(template.id, template);
  for (const template of remoteTemplates) {
    const existing = templates.get(template.id);
    if (!existing || (template.updatedAt || 0) >= (existing.updatedAt || 0)) templates.set(template.id, template);
  }

  const linkEnded = !local.budgetThread
    || local.budgetThread.status === 'left'
    || local.budgetThread.status === 'revoked'
    || local.budgetThread.status === 'none';
  const partnersCleared = linkEnded && (local.partners || []).length === 0;
  const partners = new Map<string, NonNullable<BudgetState['partners']>[number]>();
  const remotePartners = partnersCleared ? [] : (restored.manifest?.partners || remoteState?.partners || []);
  if (!partnersCleared) {
    for (const partner of local.partners || []) partners.set(partner.pubkey, partner);
    for (const partner of remotePartners) partners.set(partner.pubkey, partner);
  }

  const paymentMethods = new Set<string>([
    ...(local.paymentMethods || []),
    ...(restored.manifest?.paymentMethods || remoteState?.paymentMethods || []),
  ]);

  return {
    applied,
    state: {
      ...local,
      currentMonth: getCurrentMonth(),
      currency: restored.manifest?.currency || remoteState?.currency || local.currency || 'sats',
      budgets,
      templates: [...templates.values()],
      partners: [...partners.values()],
      userRole: partnersCleared ? (local.userRole || 'owner') : (restored.manifest?.userRole || remoteState?.userRole || local.userRole),
      defaultTemplateId: restored.manifest?.defaultTemplateId || remoteState?.defaultTemplateId || local.defaultTemplateId,
      paymentMethods: [...paymentMethods],
      budgetKeypair: local.budgetKeypair,
      accessibleBudgets: local.accessibleBudgets || [],
      budgetThread: local.budgetThread,
    },
  };
}

export function mergeImportedBudget(local: BudgetState, imported: BudgetState): {
  state: BudgetState;
  changedMonths: string[];
} {
  const { months, changed } = mergeMonthsNewest(local.budgets || [], imported.budgets || []);
  const templates = new Map<string, NonNullable<BudgetState['templates']>[number]>();
  for (const template of local.templates || []) templates.set(template.id, template);
  for (const template of imported.templates || []) {
    const existing = templates.get(template.id);
    if (!existing || (template.updatedAt || 0) >= (existing.updatedAt || 0)) templates.set(template.id, template);
  }
  return {
    changedMonths: changed,
    state: {
      ...local,
      budgets: months,
      currency: imported.currency || local.currency,
      templates: [...templates.values()],
      paymentMethods: [...new Set([...(local.paymentMethods || []), ...(imported.paymentMethods || [])])],
      partners: local.partners,
      budgetKeypair: local.budgetKeypair,
      accessibleBudgets: local.accessibleBudgets || [],
      budgetThread: local.budgetThread,
      currentMonth: getCurrentMonth(),
    },
  };
}
