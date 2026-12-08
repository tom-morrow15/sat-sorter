import type { NostrFilter } from '@nostrify/nostrify';
import type { BudgetState, MonthlyBudget } from '@/lib/budgetTypes';
import { SHARED_BUDGET_RELAYS } from '@/hooks/useSharedBudgetSync';
import {
  backupQueryTags,
  isLegacyDTag,
  opaqueDTagForKey,
  resolveBackupDTag,
} from '@/lib/budgetBackup/dTags';
import {
  BUDGET_KIND,
  MANIFEST_KEY,
  buildLegacyDeletionDraft,
  buildPrivateBudgetDraft,
  payloadForKey,
} from '@/lib/budgetBackup/protocol';
import { obtainTagKey } from '@/lib/budgetBackup/tagKey';
import {
  type PublishJob,
  type RelayAck,
  type RemoteHead,
  type RestoredBudget,
  type SyncRelay,
  type TaggedEvent,
  buildSyncRelays,
  collectEventsByTag,
  confirmationFailure,
  describeSync,
  isPublishConfirmed,
  jobId,
  jobsReady,
  markAttempt,
  payloadHash,
  planReconcile,
  releaseForOnline,
  upsertJob,
} from '@/lib/budgetBackup/rules';
import type { BackupSession } from '@/lib/budgetBackup/session';
import {
  type SyncMeta,
  type SyncRecord,
  loadSyncDb,
  saveSyncJob,
  saveSyncMeta,
  saveSyncRecord,
} from '@/lib/budgetBackup/store';
import { patchBackupSnapshot, setBackupSnapshot, type BackupSnapshot, type MonthBackupStatus } from '@/lib/budgetBackup/status';
import { publishToRelay, queryRelay } from '@/lib/budgetBackup/transport';

/**
 * Test build only. The website app on satsorter.com still reads the old
 * readable d-tags, so this APK must not publish NIP-09 deletions for them.
 * Legacy events are still read, and each month is still republished under
 * the opaque d-tag. Turn this back on only after the website app reads opaque tags.
 */
const PUBLISH_LEGACY_DELETIONS = false;

let chain: Promise<unknown> = Promise.resolve();

function enqueueWork<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.then(() => undefined, () => undefined);
  return run;
}

export function relayPlan(relays: { url: string; read: boolean; write: boolean; private?: boolean }[]): {
  publish: SyncRelay[];
  restore: SyncRelay[];
} {
  return buildSyncRelays(relays, SHARED_BUDGET_RELAYS);
}

function recordFrom(pubkey: string, key: string, payload: unknown, now: number, previous?: SyncRecord): SyncRecord {
  const hash = payloadHash(payload);
  // Month stamps are unix seconds, same as relay created_at. The manifest
  // has no stamp of its own, so it uses the time we saved it.
  const updatedAt = key === MANIFEST_KEY
    ? Math.floor(now / 1000)
    : (payload as MonthlyBudget).updatedAt;
  return {
    pubkey,
    key,
    payload,
    payloadHash: hash,
    savedAt: now,
    updatedAt,
    confirmedEventId: previous?.confirmedHash === hash ? previous.confirmedEventId : undefined,
    confirmedAt: previous?.confirmedHash === hash ? previous.confirmedAt : undefined,
    confirmedHash: previous?.confirmedHash === hash ? previous.confirmedHash : undefined,
    relayVerifiedHash: previous?.relayVerifiedHash === hash ? previous.relayVerifiedHash : undefined,
    relayVerifiedAt: previous?.relayVerifiedHash === hash ? previous.relayVerifiedAt : undefined,
    lastAcks: previous?.lastAcks,
    lastError: previous?.payloadHash === hash ? previous.lastError : undefined,
    legacyEventId: previous?.legacyEventId,
  };
}

export async function commitBudget(
  pubkey: string,
  state: BudgetState,
  options: { force?: boolean; onlyKeys?: string[] } = {},
): Promise<void> {
  await enqueueWork(async () => {
    const now = Date.now();
    const loaded = await loadSyncDb(pubkey);
    const records = new Map(loaded.records.map((record) => [record.key, record]));
    let jobs = loaded.jobs;
    const keys = options.onlyKeys ?? [...state.budgets.map((month) => month.month), MANIFEST_KEY];
    const uniqueKeys = [...new Set(keys)];
    if (!uniqueKeys.includes(MANIFEST_KEY) && options.force) uniqueKeys.push(MANIFEST_KEY);

    for (const key of uniqueKeys) {
      const payload = payloadForKey(state, key);
      if (!payload) continue;
      const previous = records.get(key);
      const next = recordFrom(pubkey, key, payload, now, previous);
      const changed = !previous || previous.payloadHash !== next.payloadHash;
      if (changed || options.force) {
        records.set(key, next);
        await saveSyncRecord(next);
        jobs = upsertJob(jobs, { pubkey, key, payloadHash: next.payloadHash }, now, options.force || changed);
        const job = jobs.find((item) => item.id === jobId(pubkey, key));
        if (job) await saveSyncJob(job);
      }
    }
    await refreshSnapshot(pubkey, navigator.onLine);
  });
}

export async function seedFromRestore(
  pubkey: string,
  state: BudgetState,
  restored: RestoredBudget | null,
): Promise<void> {
  await enqueueWork(async () => {
    const now = Date.now();
    const loaded = await loadSyncDb(pubkey);
    if (loaded.meta.reconciled) return;

    const records = new Map(loaded.records.map((record) => [record.key, record]));
    let jobs = loaded.jobs;
    const keys = [...state.budgets.map((month) => month.month), MANIFEST_KEY];

    const localHeads: { key: string; payloadHash: string; updatedAt?: number }[] = [];
    for (const key of keys) {
      const payload = payloadForKey(state, key);
      if (!payload) continue;
      const next = recordFrom(pubkey, key, payload, now, records.get(key));
      records.set(key, next);
      localHeads.push({ key, payloadHash: next.payloadHash, updatedAt: next.updatedAt });
    }

    const remote = new Map<string, RemoteHead>();
    if (restored?.reachable) {
      if (restored.manifest) {
        remote.set(MANIFEST_KEY, {
          key: MANIFEST_KEY,
          payloadHash: payloadHash(restored.manifest),
          createdAt: restored.manifestCreatedAt ?? 0,
          legacy: Boolean(restored.manifestLegacyEventId),
          legacyEventId: restored.manifestLegacyEventId,
        });
      }
      for (const item of restored.months) {
        remote.set(item.month.month, {
          key: item.month.month,
          payloadHash: payloadHash(item.month),
          updatedAt: item.month.updatedAt,
          createdAt: item.createdAt,
          legacy: Boolean(item.legacyEventId),
          legacyEventId: item.legacyEventId,
        });
      }
    }

    const plan = planReconcile(localHeads, remote, Boolean(restored?.reachable));
    for (const key of keys) {
      const record = records.get(key);
      if (!record) continue;
      if (plan.verified.includes(key)) {
        record.relayVerifiedHash = record.payloadHash;
        record.relayVerifiedAt = now;
      }
      const legacyId = remote.get(key)?.legacyEventId;
      if (legacyId) record.legacyEventId = legacyId;
      await saveSyncRecord(record);
    }
    for (const key of plan.enqueue) {
      const record = records.get(key);
      if (!record) continue;
      jobs = upsertJob(jobs, { pubkey, key, payloadHash: record.payloadHash }, now, true);
      const job = jobs.find((item) => item.id === jobId(pubkey, key));
      if (job) await saveSyncJob(job);
    }

    const meta: SyncMeta = {
      ...loaded.meta,
      pubkey,
      reconciled: true,
      missingMonths: restored?.missingMonths ?? [],
    };
    await saveSyncMeta(meta);
    await refreshSnapshot(pubkey, navigator.onLine);
  });
}

export async function releaseQueuedJobs(pubkey: string): Promise<void> {
  await enqueueWork(async () => {
    const loaded = await loadSyncDb(pubkey);
    const jobs = releaseForOnline(loaded.jobs, Date.now());
    await Promise.all(jobs.map((job) => saveSyncJob(job)));
  });
}

/** Relay OK text is shown in the app. Keep it short and drop anything that looks like event content. */
function safeRelayNote(message: string | undefined): string | undefined {
  if (!message) return undefined;
  const text = message.replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!text || text.includes('{') || text.includes('[')) return 'Relay did not accept the event';
  return text;
}

async function publishJob(
  job: PublishJob,
  record: SyncRecord,
  session: BackupSession,
  targets: SyncRelay[],
): Promise<{ job: PublishJob; record: SyncRecord; acks: RelayAck[] }> {
  const plaintext = JSON.stringify(record.payload);
  // NIP-44 to the owner's own key. The same ciphertext goes to every relay.
  const ciphertext = await session.signer.nip44.encrypt(session.pubkey, plaintext);
  const tagKey = await obtainTagKey(session.pubkey, session.signer, targets);
  const draft = buildPrivateBudgetDraft(
    opaqueDTagForKey(tagKey, job.key),
    ciphertext,
    Math.floor(Date.now() / 1000),
  );
  const event = await session.signer.signEvent(draft);

  const acks: RelayAck[] = targets.length === 0
    ? []
    : await Promise.all(targets.map(async (target) => {
      const result = await publishToRelay(target.url, event, 12_000);
      return {
        url: target.url,
        ok: result.ok,
        private: target.private,
        message: safeRelayNote(result.message),
      };
    }));

  const confirmed = isPublishConfirmed(acks);
  const nextJob = markAttempt(job, {
    confirmed,
    error: confirmed ? undefined : confirmationFailure(acks),
  }, Date.now());
  const nextRecord: SyncRecord = {
    ...record,
    lastAcks: acks,
    lastError: nextJob.lastError,
    confirmedEventId: confirmed ? event.id : record.confirmedEventId,
    confirmedAt: confirmed ? Date.now() : record.confirmedAt,
    confirmedHash: confirmed ? record.payloadHash : record.confirmedHash,
  };
  return { job: nextJob, record: nextRecord, acks };
}

export async function flushQueue(
  session: BackupSession,
  relays: { url: string; read: boolean; write: boolean; private?: boolean }[],
): Promise<{ confirmed: number; failed: number }> {
  return enqueueWork(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await refreshSnapshot(session.pubkey, false);
      return { confirmed: 0, failed: 0 };
    }
    const targets = relayPlan(relays).publish;
    let confirmed = 0;
    let failed = 0;
    const loaded = await loadSyncDb(session.pubkey);
    const records = new Map(loaded.records.map((record) => [record.key, record]));
    const due = jobsReady(loaded.jobs, Date.now(), true);
    patchBackupSnapshot({ progress: due.length ? { label: 'Backing up', done: 0, total: due.length } : null });

    const latestAcks: RelayAck[] = [];
    for (let index = 0; index < due.length; index++) {
      const job = due[index];
      if (!job) continue;
      const record = records.get(job.key);
      // A newer save replaced this job while it sat in memory. Leave the stored job alone.
      if (!record || record.payloadHash !== job.payloadHash) continue;
      try {
        const result = await publishJob(job, record, session, targets);
        await saveSyncJob(result.job);
        await saveSyncRecord(result.record);
        records.set(result.record.key, result.record);
        latestAcks.splice(0, latestAcks.length, ...result.acks);
        if (result.job.status === 'confirmed') {
          confirmed += 1;
          // Test build only. The website app on satsorter.com still reads the
          // old readable d-tags, so this APK must not publish NIP-09 deletions
          // for them. Legacy events are still read, and the month is still
          // republished under the opaque d-tag.
          if (PUBLISH_LEGACY_DELETIONS && result.record.legacyEventId) {
            const removed = await publishLegacyDeletion(session, targets, result.record.legacyEventId);
            if (removed) {
              result.record.legacyEventId = undefined;
              await saveSyncRecord(result.record);
              records.set(result.record.key, result.record);
            }
          }
        } else failed += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not sign the backup';
        const failedJob = markAttempt(job, { confirmed: false, error: message }, Date.now());
        await saveSyncJob(failedJob);
        failed += 1;
      }
      patchBackupSnapshot({ progress: { label: 'Backing up', done: index + 1, total: due.length } });
    }

    const meta = (await loadSyncDb(session.pubkey)).meta;
    if (latestAcks.length > 0) {
      await saveSyncMeta({ ...meta, lastAcks: latestAcks, lastAckAt: Date.now() });
    }
    patchBackupSnapshot({ progress: null });
    await refreshSnapshot(session.pubkey, true);
    return { confirmed, failed };
  });
}

function monthStatus(record: SyncRecord, job: PublishJob | undefined): MonthBackupStatus {
  const confirmedAt = record.confirmedAt ?? record.relayVerifiedAt;
  if (job && job.status !== 'confirmed' && job.payloadHash === record.payloadHash) {
    return {
      month: record.key,
      state: job.status === 'error' ? 'error' : 'pending',
      confirmedAt,
      detail: job.lastError || (job.status === 'error' ? 'Waiting to retry' : 'Waiting to send'),
    };
  }
  if (record.confirmedHash === record.payloadHash) {
    return { month: record.key, state: 'synced', confirmedAt: record.confirmedAt, detail: 'Confirmed by relays' };
  }
  if (record.relayVerifiedHash === record.payloadHash) {
    return { month: record.key, state: 'synced', confirmedAt: record.relayVerifiedAt, detail: 'Matches the newest relay copy' };
  }
  return { month: record.key, state: 'pending', detail: 'Not confirmed yet' };
}

export async function refreshSnapshot(pubkey: string, online: boolean): Promise<BackupSnapshot> {
  const loaded = await loadSyncDb(pubkey);
  const jobs = new Map(loaded.jobs.map((job) => [job.key, job]));
  const monthRecords = loaded.records.filter((record) => record.key !== MANIFEST_KEY);
  const months = monthRecords
    .map((record) => monthStatus(record, jobs.get(record.key)))
    .sort((a, b) => b.month.localeCompare(a.month));
  const relevantJobs = loaded.jobs.filter((job) => {
    const record = loaded.records.find((item) => item.key === job.key);
    return record && record.payloadHash === job.payloadHash && job.status !== 'confirmed';
  });
  const failed = relevantJobs.filter((job) => job.status === 'error').length;
  const pending = relevantJobs.filter((job) => job.status === 'pending').length;
  const unverified = loaded.records.filter((record) => {
    const job = jobs.get(record.key);
    if (job && job.payloadHash === record.payloadHash && job.status !== 'confirmed') return false;
    return record.confirmedHash !== record.payloadHash && record.relayVerifiedHash !== record.payloadHash;
  }).length;
  const described = loaded.meta.reconciled
    ? describeSync({
      loggedIn: true,
      canSync: true,
      online,
      pending,
      failed,
      publishing: false,
      unverified,
    })
    : { state: online ? 'pending' as const : 'offline' as const, text: online ? '1 pending' : 'Offline' };
  const confirmedTimes = loaded.records
    .map((record) => record.confirmedAt ?? record.relayVerifiedAt)
    .filter((value): value is number => typeof value === 'number');
  const lastError = relevantJobs.find((job) => job.lastError)?.lastError ?? null;
  const next: BackupSnapshot = {
    state: described.state,
    text: described.text,
    online,
    canSync: true,
    loggedIn: true,
    pending: pending + failed,
    lastConfirmedAt: confirmedTimes.length ? Math.max(...confirmedTimes) : null,
    months,
    relayResults: loaded.meta.lastAcks ?? [],
    missingMonths: loaded.meta.missingMonths ?? [],
    progress: null,
    lastError,
  };
  setBackupSnapshot(next);
  return next;
}

async function publishLegacyDeletion(
  session: BackupSession,
  targets: SyncRelay[],
  eventId: string,
): Promise<boolean> {
  try {
    const draft = buildLegacyDeletionDraft(eventId, Math.floor(Date.now() / 1000));
    const event = await session.signer.signEvent(draft);
    const acks: RelayAck[] = await Promise.all(targets.map(async (target) => {
      const result = await publishToRelay(target.url, event, 12_000);
      return { url: target.url, ok: result.ok, private: target.private, message: safeRelayNote(result.message) };
    }));
    return isPublishConfirmed(acks);
  } catch {
    console.warn('[budget-backup] legacy deletion was not confirmed');
    return false;
  }
}

export async function restorePersonalBudget(args: {
  pubkey: string;
  decrypt: (ciphertext: string) => Promise<string>;
  relays: SyncRelay[];
  tagKey?: Uint8Array;
  localKeys?: string[];
  onProgress?: (label: string, done: number, total: number) => void;
}): Promise<RestoredBudget> {
  const urls = [...new Set(args.relays.map((relay) => relay.url))];
  const empty: RestoredBudget = {
    manifest: null,
    months: [],
    missingMonths: [],
    legacy: null,
    reachable: false,
  };
  if (urls.length === 0) return empty;

  const query = async (url: string, dTags: string[], timeoutMs: number): Promise<TaggedEvent[]> => {
    const filter: NostrFilter = {
      kinds: [BUDGET_KIND],
      authors: [args.pubkey],
      '#d': dTags,
    };
    const events = await queryRelay(url, [filter], timeoutMs);
    return events.map((event) => ({
      id: event.id,
      created_at: event.created_at,
      tags: event.tags,
      content: event.content,
    }));
  };

  const knownKeys = [...new Set([MANIFEST_KEY, ...(args.localKeys ?? [])])];
  const resolve = (dTag: string) => resolveBackupDTag(dTag, args.tagKey, knownKeys);
  args.onProgress?.('Looking for your backup', 0, 1);
  let manifestEvents: Map<string, TaggedEvent>;
  try {
    const manifestTags = args.tagKey
      ? backupQueryTags(args.tagKey, [MANIFEST_KEY])
      : [logicalManifestTag()];
    const manifest = await collectEventsByTag(urls, manifestTags, query, resolve);
    manifestEvents = manifest.byTag;
  } catch {
    console.warn('[budget-backup] manifest query failed');
    return empty;
  }

  const manifestEvent = manifestEvents.get(MANIFEST_KEY);
  if (!manifestEvent) {
    return { ...empty, reachable: true };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await args.decrypt(manifestEvent.content));
  } catch {
    console.warn('[budget-backup] could not decrypt manifest');
    return { ...empty, reachable: true, manifestCreatedAt: manifestEvent.created_at };
  }

  if (!parsed || typeof parsed !== 'object') return { ...empty, reachable: true };

  const record = parsed as Record<string, unknown>;
  if (record.version !== 2 || !Array.isArray(record.months)) {
    const legacy = legacyBudget(parsed, manifestEvent.created_at);
    return {
      manifest: null,
      months: [],
      missingMonths: [],
      legacy,
      manifestCreatedAt: manifestEvent.created_at,
      reachable: true,
    };
  }

  const manifest = record as unknown as RestoredBudget['manifest'];
  const months = (manifest?.months ?? []).filter((month) => typeof month === 'string');
  const monthKeys = [...new Set([...months, ...(args.localKeys ?? []).filter((key) => key !== MANIFEST_KEY)])];
  const resolveMonths = (dTag: string) => resolveBackupDTag(dTag, args.tagKey, monthKeys);
  args.onProgress?.('Downloading months', 0, monthKeys.length);
  const monthTags = args.tagKey ? backupQueryTags(args.tagKey, monthKeys) : monthKeys.map((month) => `${'sat-sorter/budget-data/'}${month}`);
  const collected = await collectEventsByTag(urls, monthTags, query, resolveMonths);

  const decrypted: RestoredBudget['months'] = [];
  const events = [...collected.byTag.entries()];
  for (let index = 0; index < events.length; index++) {
    const entry = events[index];
    if (!entry) continue;
    const [key, event] = entry;
    args.onProgress?.('Decrypting', index, events.length);
    try {
      const data = JSON.parse(await args.decrypt(event.content)) as MonthlyBudget;
      if (data && typeof data === 'object' && data.month === key) {
        if (data.updatedAt == null) data.updatedAt = event.created_at;
        const dTag = event.tags.find((tag) => tag[0] === 'd')?.[1] ?? '';
        decrypted.push({
          month: data,
          createdAt: event.created_at,
          legacyEventId: isLegacyDTag(dTag) ? event.id : undefined,
        });
      }
    } catch {
      console.warn('[budget-backup] could not decrypt a month');
    }
    args.onProgress?.('Decrypting', index + 1, events.length);
  }

  const got = new Set(decrypted.map((item) => item.month.month));
  return {
    manifest,
    months: decrypted,
    missingMonths: months.filter((month) => !got.has(month)),
    legacy: null,
    manifestCreatedAt: manifestEvent.created_at,
    manifestLegacyEventId: isLegacyDTag(manifestEvent.tags.find((tag) => tag[0] === 'd')?.[1] ?? '')
      ? manifestEvent.id
      : undefined,
    reachable: true,
  };
}

function logicalManifestTag(): string {
  return 'sat-sorter/budget-data';
}

function legacyBudget(parsed: unknown, createdAt: number): BudgetState | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const record = parsed as { data?: BudgetState; budgets?: MonthlyBudget[] };
  const budget = record.data && Array.isArray(record.data.budgets)
    ? record.data
    : Array.isArray(record.budgets)
      ? record as BudgetState
      : null;
  if (!budget) return null;
  return {
    ...budget,
    budgets: budget.budgets.map((month) => (
      month.updatedAt == null ? { ...month, updatedAt: createdAt } : month
    )),
  };
}

export function rememberProgress(label: string, done: number, total: number): void {
  patchBackupSnapshot({ progress: { label, done, total } });
}

export function clearProgress(): void {
  patchBackupSnapshot({ progress: null });
}

export async function backupEverything(
  session: BackupSession,
  relays: { url: string; read: boolean; write: boolean; private?: boolean }[],
  state: BudgetState,
): Promise<{ confirmed: number; failed: number }> {
  await commitBudget(session.pubkey, state, { force: true });
  return flushQueue(session, relays);
}

export async function noteMissingMonths(pubkey: string, missing: string[]): Promise<void> {
  const loaded = await loadSyncDb(pubkey);
  await saveSyncMeta({ ...loaded.meta, missingMonths: missing });
  await refreshSnapshot(pubkey, navigator.onLine);
}

