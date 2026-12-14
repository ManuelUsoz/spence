import { Clock, Context, Effect, Layer, Schema, Semaphore } from 'effect';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { AcpSessionId } from '../acp/acpSession';
import { AgentId, Effort } from '../../src/shared/agents/agents.rpc';
import {
  ComposerDraft,
  ContextUsageReading,
  ForkLineage,
  ForkTarget,
  HandoffAttempt,
  SessionError,
  SessionId,
  type SessionSummary,
  type SessionWorkerSummary,
  WorkerKind,
  TurnId,
  type TranscriptEvent,
  type TranscriptItem,
} from '../../src/shared/sessions/sessions.rpc';
import { WorkflowKind, WorkflowTarget } from '../../src/shared/settings/settings.rpc';
import {
  CustomGroupId,
  PermissionMode,
  ProjectId,
  Timestamp,
} from '../../src/shared/projects/projects.rpc';
import { layerStoreUserData, Store, type VersionedFile } from '../store/store';
import { FeedbackEntry } from '../feedback/feedback';
import { capOutputTail } from '../../src/shared/sessions/output-tail';
import {
  applyStatusFold,
  createMutableStatusFold,
  snapshotStatusFold,
  type MutableStatusFold,
  type TranscriptStatusFold,
} from './status-fold';
import { makeCoordinationStore, type CoordinationStore } from './coordination-store';
import { inlineEvent, StoredEvent, storeEvent, type BlobBytes } from './transcript-file';

export const AgentContextId = Schema.String.pipe(Schema.brand('AgentContextId')).annotate({
  identifier: 'AgentContextId',
});
export type AgentContextId = typeof AgentContextId.Type;

/** One stretch of a Session during which one Agent retains its conversational memory (spec 2.4). */
export const AgentContext = Schema.Struct({
  id: AgentContextId,
  agentId: AgentId,
  /** Every ACP session id opened in this Agent context, newest last. */
  acpSessionIds: Schema.Array(AcpSessionId),
  createdAt: Timestamp,
  retiredAt: Schema.optionalKey(Timestamp),
}).annotate({ identifier: 'AgentContext' });
export type AgentContext = typeof AgentContext.Type;

export const WorkflowVerification = Schema.Struct({
  workflow: Schema.optionalKey(WorkflowKind),
  turnId: TurnId,
  worktree: Schema.String,
  verifier: WorkflowTarget,
  baseline: Schema.Struct({
    staged: Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
    working: Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
  }),
  phase: Schema.Literals(['preparing', 'implementing', 'verifying']),
}).annotate({ identifier: 'WorkflowVerification' });
export type WorkflowVerification = typeof WorkflowVerification.Type;

/** `sessions/<id>/session.json`: what Spence keeps about a Session besides its Transcript (spec 2.4). */
export const SessionMeta = Schema.Struct({
  id: SessionId,
  projectId: ProjectId,
  /** The folder the Session runs in; the Project folder in v1. */
  cwd: Schema.String,
  agentId: AgentId,
  userTitle: Schema.optionalKey(Schema.String),
  autoTitle: Schema.optionalKey(Schema.String),
  autoTitleImageCount: Schema.optionalKey(Schema.Number),
  autoTitleIsPlaceholder: Schema.Boolean,
  createdAt: Timestamp,
  lastActivityAt: Timestamp,
  archivedAt: Schema.optionalKey(Timestamp),
  /** True when the user pinned this Session in the sidebar. */
  pinned: Schema.optionalKey(Schema.Boolean),
  /** An Agent-created Session is kept while its first Message is still queued. */
  coordinatedStart: Schema.optionalKey(Schema.Literal(true)),
  activeContextId: AgentContextId,
  /** Durable Agent contexts in chronological order; retired contexts are never resurrected. */
  contexts: Schema.Array(AgentContext),
  /** True when reopening failed to restore the active context, until resolved by the user. */
  memoryLost: Schema.optionalKey(Schema.Boolean),
  /** The last chosen options. */
  model: Schema.optionalKey(Schema.String),
  effort: Schema.optionalKey(Effort),
  permissionMode: PermissionMode,
  /** The last valid reported Context usage, restored as `historical` on reopen. */
  contextUsage: Schema.optionalKey(ContextUsageReading),
  /** Timestamp of the last completed Compaction (used to avoid re-compacting idle threads). */
  lastCompactedAt: Schema.optionalKey(Timestamp),
  /** Immediate Parent Session for a Worker, independent of Fork lineage. */
  parentSessionId: Schema.optionalKey(SessionId),
  /** Parent Session's Turn that spawned this Worker, when known at spawn time. */
  parentTurnId: Schema.optionalKey(TurnId),
  /** Absent on legacy native records; owned Workers must be explicitly marked. */
  workerKind: Schema.optionalKey(WorkerKind),
  workflowTurnId: Schema.optionalKey(TurnId),
  /** The purpose a workflow gave this Worker; kept apart from the title, which later turns may replace. */
  workflowRole: Schema.optionalKey(Schema.String),
  workflowVerifications: Schema.optionalKey(Schema.Array(WorkflowVerification)),
  /**
   * Whether a native Worker was last known working (running or waiting for Permission). Absent on records from
   * before it was kept: restoration then falls back to an unfinished Turn in the Transcript.
   */
  workerActive: Schema.optionalKey(Schema.Boolean),
  /** Native identity within the immediate Parent Session; never exposed to the renderer. */
  nativeWorkerId: Schema.optionalKey(Schema.String),
  /** The Parent's Agent context scopes native IDs across context replacement. */
  nativeWorkerParentContextId: Schema.optionalKey(AgentContextId),
  /** Durable lineage when this Session is a Fork (spec 2.6). */
  forkLineage: Schema.optionalKey(ForkLineage),
  /** Reciprocal links to surviving Forks branched from this Session (spec 2.6). */
  forks: Schema.optionalKey(Schema.Array(ForkTarget)),
  /** Owning Device id for a Paired remote Session; absent or `'local'` on the Local device. */
  deviceId: Schema.optionalKey(Schema.String),
  /** Incremented whenever a Session rewind replaces the Transcript with an earlier prefix. */
  transcriptGeneration: Schema.optionalKey(Schema.Number),
  /** Optional per-Project Custom group id; absent means Ungrouped. */
  customGroupId: Schema.optionalKey(CustomGroupId),
});
export type SessionMeta = typeof SessionMeta.Type;

type WorkerShape = Pick<SessionMeta, 'parentSessionId' | 'workerKind'>;

/** A Spence-owned Worker: explicitly marked and with an immediate Parent. */
export const isOwnedWorker = (
  meta: WorkerShape | undefined,
): meta is WorkerShape & { readonly parentSessionId: SessionId } =>
  meta?.workerKind === 'owned' && meta.parentSessionId !== undefined;

/** A provider-native Worker: has a Parent but is not Spence-owned (legacy records carry no kind). */
export const isNativeWorker = (meta: WorkerShape): boolean =>
  meta.parentSessionId !== undefined && meta.workerKind !== 'owned';

/** The current active Agent context of a Session, if present. */
export const activeContextOf = (meta: SessionMeta): AgentContext | undefined =>
  meta.contexts.find((context) => context.id === meta.activeContextId);

export { FeedbackEntry } from '../feedback/feedback';

export interface SessionStoreShape {
  readonly coordination: CoordinationStore;
  /** Persist an announced Worker immediately, or return the existing identity for a repeat announcement. */
  readonly ensureWorker: (
    meta: SessionMeta & { readonly parentSessionId: SessionId },
    nativeWorkerId: string,
    parentContextId: AgentContextId,
  ) => Effect.Effect<SessionMeta, SessionError>;
  readonly workflowBaselinePath: (id: SessionId, turn: TurnId) => string | undefined;
  /** Directory under the Store where Rewind checkpoints for a Session live, or undefined for an unsafe id. */
  readonly checkpointsDir: (id: SessionId) => string | undefined;
  /**
   * Flushes pending writes, atomically truncates the Transcript to events with `seq <= keepUpToSeq`,
   * rebuilds the status fold, increments `transcriptGeneration`, and returns the retained events (inlined).
   */
  readonly truncateTranscript: (
    id: SessionId,
    keepUpToSeq: number,
  ) => Effect.Effect<
    { readonly generation: number; readonly events: ReadonlyArray<TranscriptEvent> },
    SessionError
  >;
  /** Starts a draft Session: kept in memory only, and written with its first appended event. */
  readonly createDraft: (meta: SessionMeta) => Effect.Effect<void>;
  readonly keepDraft: (id: SessionId) => Effect.Effect<void, SessionError>;
  readonly hasCoordinationEvent: (
    id: SessionId,
    tag: 'Notice' | 'TurnStarted',
    exchange: string,
  ) => Effect.Effect<boolean, SessionError>;
  /**
   * Numbers items as the Session's next events and queues them for the next batch (about every 250 ms).
   * Returns the events, for the live stream.
   */
  readonly append: (
    id: SessionId,
    items: ReadonlyArray<TranscriptItem>,
  ) => Effect.Effect<ReadonlyArray<TranscriptEvent>, SessionError>;
  /**
   * Records the Session's last chosen options in `session.json`, with its next batch. A draft keeps them in memory
   * until its first event; a Session the store does not know is left alone.
   */
  readonly setOptions: (
    id: SessionId,
    options: Partial<Pick<SessionMeta, 'model' | 'effort' | 'permissionMode'>>,
  ) => Effect.Effect<void>;
  /** Writes the Session's queued events now, e.g. at Turn end. */
  readonly flush: (id: SessionId) => Effect.Effect<void, SessionError>;
  /** The Session's events after `afterSeq` (all when absent), written or still queued, with blobs inlined. */
  readonly replay: (
    id: SessionId,
    afterSeq?: number,
  ) => Effect.Effect<ReadonlyArray<TranscriptEvent>, SessionError>;
  /** Incremental status/lastTurn/retry fold for the Session, cached in memory without reading blobs. */
  readonly statusFold: (id: SessionId) => Effect.Effect<TranscriptStatusFold, SessionError>;
  /** What Spence keeps about the Session (a draft's too); `NotFound` when it has none. */
  readonly get: (id: SessionId) => Effect.Effect<SessionMeta, SessionError>;
  /** Records the newest ACP session id on the current active Agent context, unless already last. */
  readonly addAcpSession: (
    id: SessionId,
    acpSessionId: AcpSessionId,
  ) => Effect.Effect<void, SessionError>;
  /** Retires the current active Agent context and starts a fresh one for `agentId`. */
  readonly startContext: (
    id: SessionId,
    agentId: AgentId,
  ) => Effect.Effect<AgentContext, SessionError>;
  /** Persists or clears the `memoryLost` reopen gate for a Session. */
  readonly setMemoryLost: (id: SessionId, lost: boolean) => Effect.Effect<void, SessionError>;
  /** A Project's kept top-level Sessions, most recent activity first. Drafts and Workers are not listed. */
  readonly list: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<SessionSummary>>;
  /** Every kept Session across all Projects. Drafts are not listed. */
  readonly listAll: Effect.Effect<ReadonlyArray<SessionMeta>>;
  /**
   * Points every Session whose `cwd` is the old folder (`isOldFolder`) at `to`, drafts included. A Session file that
   * cannot be read, or one from a newer Spence, is left untouched.
   */
  readonly relocate: (isOldFolder: (cwd: string) => boolean, to: string) => Effect.Effect<void>;
  /** Clears `customGroupId` on every Session in `projectId` currently assigned to `groupId`. */
  readonly clearCustomGroup: (projectId: ProjectId, groupId: CustomGroupId) => Effect.Effect<void>;
  /** Changes what is kept about a Session (`session.json`), written with the next batch. */
  readonly updateMeta: (
    id: SessionId,
    change: (meta: SessionMeta) => SessionMeta,
  ) => Effect.Effect<void, SessionError>;
  /** Removes a Session (or draft) from memory and its `sessions/<id>/` folder from disk. */
  readonly remove: (id: SessionId) => Effect.Effect<void>;
  /** What is kept about a Session, drafts included. */
  readonly meta: (id: SessionId) => Effect.Effect<SessionMeta, SessionError>;
  /** Persists a failed/interrupted `HandoffAttempt` on the source Session, newest first. */
  readonly saveHandoffAttempt: (
    id: SessionId,
    attempt: HandoffAttempt,
  ) => Effect.Effect<void, SessionError>;
  /** Lists persisted `HandoffAttempt`s for a Session, newest first. */
  readonly listHandoffAttempts: (
    id: SessionId,
  ) => Effect.Effect<ReadonlyArray<HandoffAttempt>, SessionError>;
  /** Appends an Agent feedback entry locally under `<userData>/spence/feedback.jsonl` and returns its path. */
  readonly appendFeedback: (entry: FeedbackEntry) => Effect.Effect<string>;
  /** True when the Session has been persisted on disk (not an unprompted in-memory draft). */
  readonly isKept: (id: SessionId) => Effect.Effect<boolean>;
  /** Persists or clears the unsent Composer draft for a kept Session (`sessions/<id>/composer-draft.json`). */
  readonly saveComposerDraft: (
    id: SessionId,
    draft: ComposerDraft | undefined,
  ) => Effect.Effect<void>;
  /** Loads all persisted non-empty Composer drafts for kept Sessions on disk. */
  readonly loadComposerDrafts: Effect.Effect<ReadonlyMap<SessionId, ComposerDraft>>;
}

/** Sessions and their Transcripts in the Store, under `sessions/<sessionId>/`. */
export class SessionStore extends Context.Service<SessionStore, SessionStoreShape>()(
  'sessions/SessionStore',
) {}

/** How long appended events may wait before they are written. */
export const BATCH_INTERVAL = '250 millis';

const SESSIONS = 'sessions';
/** Ids become folder names: anything else could escape `sessions/`. */
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

const sessionDir = (id: SessionId) => path.join(SESSIONS, id);
const transcriptFile = (id: SessionId) => path.join(sessionDir(id), 'transcript.jsonl');
const blobsDir = (id: SessionId) => path.join(sessionDir(id), 'blobs');

const migrateV1ToV2 = (body: unknown): unknown => {
  if (typeof body !== 'object' || body === null) return body;
  const record = body as Record<string, unknown>;
  const { acpSessionIds, ...rest } = record;
  const contextId = 'ctx-1';
  return {
    ...rest,
    activeContextId: contextId,
    contexts: [
      {
        id: contextId,
        agentId: record['agentId'],
        acpSessionIds: Array.isArray(acpSessionIds) ? acpSessionIds : [],
        createdAt: record['createdAt'],
      },
    ],
  };
};

const metaFile = (id: SessionId): VersionedFile<SessionMeta | undefined> => ({
  file: path.join(sessionDir(id), 'session.json'),
  version: 2,
  migrations: [migrateV1ToV2],
  schema: Schema.UndefinedOr(SessionMeta),
  initial: () => undefined,
});

const HandoffAttemptsData = Schema.Struct({
  attempts: Schema.Array(HandoffAttempt),
});
type HandoffAttemptsData = typeof HandoffAttemptsData.Type;

const handoffsFile = (id: SessionId): VersionedFile<HandoffAttemptsData> => ({
  file: path.join(sessionDir(id), 'handoffs.json'),
  version: 1,
  migrations: [],
  schema: HandoffAttemptsData,
  initial: () => ({ attempts: [] }),
});

const ComposerDraftData = Schema.Struct({
  draft: Schema.NullOr(ComposerDraft),
});
type ComposerDraftData = typeof ComposerDraftData.Type;

const composerDraftFile = (id: SessionId): VersionedFile<ComposerDraftData> => ({
  file: path.join(sessionDir(id), 'composer-draft.json'),
  version: 1,
  migrations: [],
  schema: ComposerDraftData,
  initial: () => ({ draft: null }),
});

/** A Session this run has touched. */
interface Entry {
  meta: SessionMeta;
  lastSeq: number;
  /** Written events cached in memory so replay never re-reads and re-parses `transcript.jsonl`. */
  stored: Array<StoredEvent>;
  /** Appended, not yet written. */
  pending: Array<TranscriptEvent>;
  metaDirty: boolean;
  fold: MutableStatusFold;
}

/** Coalesces adjacent `MessageDelta`, `ThoughtDelta`, and `StepDelta` items with the same `id`. */
export const coalesceTranscriptItems = (
  items: ReadonlyArray<TranscriptItem>,
): ReadonlyArray<TranscriptItem> => {
  if (items.length <= 1) return items;
  const out: Array<TranscriptItem> = [];
  for (const item of items) {
    const prev = out.at(-1);
    if (prev !== undefined) {
      if (prev._tag === 'MessageDelta' && item._tag === 'MessageDelta' && prev.id === item.id) {
        out[out.length - 1] = { ...prev, text: prev.text + item.text };
        continue;
      }
      if (prev._tag === 'ThoughtDelta' && item._tag === 'ThoughtDelta' && prev.id === item.id) {
        out[out.length - 1] = { ...prev, text: prev.text + item.text };
        continue;
      }
      if (prev._tag === 'StepDelta' && item._tag === 'StepDelta' && prev.id === item.id) {
        const capped = capOutputTail(prev.output + item.output);
        out[out.length - 1] = {
          ...prev,
          output: capped.text,
          ...(prev.truncated === true || item.truncated === true || capped.truncated
            ? { truncated: true }
            : {}),
        };
        continue;
      }
    }
    out.push(item);
  }
  return out;
};

/** Coalesces adjacent delta events with the same `id` on full replay (`afterSeq === 0`), keeping the last `seq`/`at`. */
const coalesceReplayEvents = (
  events: ReadonlyArray<TranscriptEvent>,
): ReadonlyArray<TranscriptEvent> => {
  if (events.length <= 1) return events;
  const out: Array<TranscriptEvent> = [];
  for (const event of events) {
    const prev = out.at(-1);
    if (prev !== undefined) {
      const p = prev.item;
      const c = event.item;
      if (p._tag === 'MessageDelta' && c._tag === 'MessageDelta' && p.id === c.id) {
        out[out.length - 1] = {
          seq: event.seq,
          at: event.at,
          item: { ...p, text: p.text + c.text },
        };
        continue;
      }
      if (p._tag === 'ThoughtDelta' && c._tag === 'ThoughtDelta' && p.id === c.id) {
        out[out.length - 1] = {
          seq: event.seq,
          at: event.at,
          item: { ...p, text: p.text + c.text },
        };
        continue;
      }
      if (p._tag === 'StepDelta' && c._tag === 'StepDelta' && p.id === c.id) {
        const capped = capOutputTail(p.output + c.output);
        out[out.length - 1] = {
          seq: event.seq,
          at: event.at,
          item: {
            ...p,
            output: capped.text,
            ...(p.truncated === true || c.truncated === true || capped.truncated
              ? { truncated: true }
              : {}),
          },
        };
        continue;
      }
    }
    out.push(event);
  }
  return out;
};

const notFound = (id: SessionId) =>
  new SessionError({ reason: 'NotFound', detail: `no Session ${id}` });

/** The workflow a Session last orchestrated, as the summary field; nothing when it never ran one. */
const workflowOf = (meta: SessionMeta) => {
  const workflow = meta.workflowVerifications?.at(-1)?.workflow;
  return workflow === undefined ? {} : { workflow };
};

const toSummary = (
  meta: SessionMeta,
  workers: ReadonlyArray<SessionWorkerSummary>,
): SessionSummary => ({
  id: meta.id,
  agentId: meta.agentId,
  cwd: meta.cwd,
  title: {
    ...(meta.userTitle === undefined ? {} : { user: meta.userTitle }),
    ...(meta.autoTitle === undefined ? {} : { auto: meta.autoTitle }),
    ...(meta.autoTitleImageCount === undefined ? {} : { autoImageCount: meta.autoTitleImageCount }),
    autoIsPlaceholder: meta.autoTitleIsPlaceholder,
  },
  lastActivityAt: meta.lastActivityAt,
  status: 'idle',
  ...(meta.archivedAt === undefined ? {} : { archivedAt: meta.archivedAt }),
  ...(meta.customGroupId === undefined ? {} : { customGroupId: meta.customGroupId }),
  ...(meta.pinned === true ? { pinned: true } : {}),
  ...(workers.length === 0 ? {} : { workerCount: workers.length, workers }),
  ...workflowOf(meta),
});

const workerSummariesByParent = (metas: ReadonlyArray<SessionMeta>) => {
  const children = new Map<SessionId, Array<SessionWorkerSummary>>();
  for (const meta of metas) {
    const parentSessionId = meta.parentSessionId;
    if (parentSessionId === undefined || meta.archivedAt !== undefined) continue;
    const siblings = children.get(parentSessionId) ?? [];
    siblings.push({
      sessionId: meta.id,
      parentSessionId,
      title: meta.userTitle ?? meta.autoTitle ?? 'Worker',
      state: isNativeWorker(meta) && meta.workerActive === true ? 'unknown' : 'idle',
      ...(meta.workflowRole === undefined ? {} : { role: meta.workflowRole }),
    });
    children.set(parentSessionId, siblings);
  }
  return children;
};

const workerDescendants = (
  children: ReadonlyMap<SessionId, ReadonlyArray<SessionWorkerSummary>>,
  root: SessionId,
): ReadonlyArray<SessionWorkerSummary> => {
  const descendants: SessionWorkerSummary[] = [];
  const pending = [root];
  const seen = new Set(pending);
  for (const parent of pending) {
    for (const worker of children.get(parent) ?? []) {
      if (seen.has(worker.sessionId)) continue;
      seen.add(worker.sessionId);
      descendants.push(worker);
      pending.push(worker.sessionId);
    }
  }
  return descendants;
};

export const layerSessionStore = Layer.effect(
  SessionStore,
  Effect.gen(function* () {
    const store = yield* Store;
    const coordination = yield* makeCoordinationStore;
    const lock = (yield* Semaphore.make(1)).withPermit;
    const entries = new Map<SessionId, Entry>();

    const blobs = (id: SessionId): BlobBytes => ({
      put: (bytes) => store.putBlob(blobsDir(id), bytes),
      get: (hash) => store.getBlob(blobsDir(id), hash).pipe(Effect.orDie),
    });

    const readStored = (id: SessionId) =>
      store.readLines(transcriptFile(id), StoredEvent).pipe(Effect.orDie);

    /** The Session's entry, loaded from disk on first use. */
    const load = Effect.fnUntraced(function* (id: SessionId) {
      const known = entries.get(id);
      if (known !== undefined) return known;
      if (!SAFE_ID.test(id)) return yield* notFound(id);
      const meta = yield* store.readVersioned(metaFile(id));
      if (meta === undefined) return yield* notFound(id);
      const stored = yield* readStored(id);
      const fold = createMutableStatusFold();
      for (const event of stored) applyStatusFold(fold, event.item, event.at);
      const entry: Entry = {
        meta,
        lastSeq: stored.at(-1)?.seq ?? 0,
        stored: [...stored],
        pending: [],
        metaDirty: false,
        fold,
      };
      entries.set(id, entry);
      return entry;
    });

    /** `load` for callers that cannot act on an unreadable Session file. */
    const loadOrDie = (id: SessionId) =>
      load(id).pipe(Effect.catchTag('StoreError', (error) => Effect.die(error)));

    /** Writes an entry's queued events; uninterruptible, so a batch is never written twice. */
    const write = (id: SessionId, entry: Entry) =>
      Effect.gen(function* () {
        if (entry.pending.length === 0 && !entry.metaDirty) return;
        const batch = [...entry.pending];
        const stored = yield* Effect.forEach(batch, storeEvent(blobs(id)));
        if (entry.metaDirty) yield* store.writeVersioned(metaFile(id), entry.meta);
        entry.metaDirty = false;
        if (stored.length > 0) {
          yield* store.appendLines(transcriptFile(id), StoredEvent, stored);
          entry.stored.push(...stored);
        }
        entry.pending.splice(0, batch.length);
      }).pipe(Effect.uninterruptible);

    const flushAll = lock(
      Effect.suspend(() =>
        Effect.forEach([...entries], ([id, entry]) => write(id, entry), { discard: true }),
      ),
    );

    yield* Effect.addFinalizer(() => flushAll);
    yield* Effect.forkScoped(
      Effect.forever(Effect.sleep(BATCH_INTERVAL).pipe(Effect.andThen(flushAll))),
    );

    const createDraft = (meta: SessionMeta) =>
      lock(
        Effect.sync(() => {
          entries.set(meta.id, {
            meta,
            lastSeq: 0,
            stored: [],
            pending: [],
            metaDirty: false,
            fold: createMutableStatusFold(),
          });
        }),
      );

    const keepDraft = (id: SessionId) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          entry.metaDirty = true;
          yield* write(id, entry);
        }),
      );

    const append = (id: SessionId, items: ReadonlyArray<TranscriptItem>) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          const coalesced = coalesceTranscriptItems(items);
          if (coalesced.length === 0) return [];
          const at = yield* Clock.currentTimeMillis;
          const events = coalesced.map((item): TranscriptEvent => {
            applyStatusFold(entry.fold, item, at);
            return { seq: ++entry.lastSeq, at, item };
          });
          entry.pending.push(...events);
          entry.meta = { ...entry.meta, lastActivityAt: at };
          entry.metaDirty = true;
          return events;
        }),
      );

    const setOptions = (
      id: SessionId,
      options: Partial<Pick<SessionMeta, 'model' | 'effort' | 'permissionMode'>>,
    ) =>
      lock(
        loadOrDie(id).pipe(
          Effect.map((entry) => {
            entry.meta = { ...entry.meta, ...options };
            // A draft is written with its first event, options included.
            if (entry.lastSeq > 0) entry.metaDirty = true;
          }),
          Effect.catchTag('SessionError', () => Effect.void),
        ),
      );

    const flush = (id: SessionId) =>
      lock(loadOrDie(id).pipe(Effect.flatMap((entry) => write(id, entry))));

    const truncateTranscript = (id: SessionId, keepUpToSeq: number) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          // Flush any pending events first so stored transcript is complete before truncation.
          yield* write(id, entry);
          const kept = entry.stored.filter((event) => event.seq <= keepUpToSeq);
          const generation = (entry.meta.transcriptGeneration ?? 0) + 1;
          const now = Timestamp.make(yield* Clock.currentTimeMillis);
          const { contextUsage: _dropUsage, memoryLost: _dropLost, ...restMeta } = entry.meta;
          entry.meta = {
            ...restMeta,
            transcriptGeneration: generation,
            lastActivityAt: now,
          };
          entry.stored = [...kept];
          entry.pending = [];
          entry.lastSeq = kept.at(-1)?.seq ?? 0;
          entry.fold = createMutableStatusFold();
          for (const event of kept) applyStatusFold(entry.fold, event.item, event.at);
          entry.metaDirty = false;
          yield* store.writeLines(transcriptFile(id), StoredEvent, kept);
          yield* store.writeVersioned(metaFile(id), entry.meta);
          const inlined = yield* Effect.forEach(kept, inlineEvent(blobs(id)));
          return { generation, events: inlined };
        }).pipe(Effect.uninterruptible),
      );

    const replay = (id: SessionId, afterSeq = 0) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          const inlined = yield* Effect.forEach(
            entry.stored.filter((event) => event.seq > afterSeq),
            inlineEvent(blobs(id)),
          );
          const combined = [...inlined, ...entry.pending.filter((event) => event.seq > afterSeq)];
          return afterSeq === 0 ? coalesceReplayEvents(combined) : combined;
        }),
      );

    const statusFold = (id: SessionId) =>
      lock(loadOrDie(id).pipe(Effect.map((entry) => snapshotStatusFold(entry.fold))));

    const hasCoordinationEvent: SessionStoreShape['hasCoordinationEvent'] = (id, tag, exchange) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          const matches = ({ item }: Pick<TranscriptEvent | StoredEvent, 'item'>) =>
            item._tag === tag &&
            (item._tag === 'Notice' ? item.sent?.id === exchange : item.turnId === exchange);
          if (entry.pending.some(matches)) return true;
          return entry.stored.some(matches);
        }),
      );

    const get = (id: SessionId) => lock(loadOrDie(id).pipe(Effect.map((entry) => entry.meta)));

    const addAcpSession = (id: SessionId, acpSessionId: AcpSessionId) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          const active = activeContextOf(entry.meta);
          if (active === undefined || active.acpSessionIds.at(-1) === acpSessionId) return;
          entry.meta = {
            ...entry.meta,
            contexts: entry.meta.contexts.map((context) =>
              context.id === active.id
                ? { ...context, acpSessionIds: [...context.acpSessionIds, acpSessionId] }
                : context,
            ),
          };
          // A draft is written with its first event.
          if (entry.lastSeq > 0) entry.metaDirty = true;
        }),
      );

    const startContext = (id: SessionId, agentId: AgentId) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          const now = Timestamp.make(yield* Clock.currentTimeMillis);
          const next: AgentContext = {
            id: AgentContextId.make(randomUUID()),
            agentId,
            acpSessionIds: [],
            createdAt: now,
          };
          const { memoryLost: _dropLost, ...rest } = entry.meta;
          entry.meta = {
            ...rest,
            agentId,
            activeContextId: next.id,
            contexts: [
              ...entry.meta.contexts.map((context) =>
                context.id === entry.meta.activeContextId && context.retiredAt === undefined
                  ? { ...context, retiredAt: now }
                  : context,
              ),
              next,
            ],
          };
          if (entry.lastSeq > 0) entry.metaDirty = true;
          return next;
        }),
      );

    const setMemoryLost = (id: SessionId, lost: boolean) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          if (lost) {
            entry.meta = { ...entry.meta, memoryLost: true };
          } else {
            const { memoryLost: _drop, ...rest } = entry.meta;
            entry.meta = rest;
          }
          if (entry.lastSeq > 0) entry.metaDirty = true;
        }),
      );

    /** Every Session this run knows of: on disk or in memory, drafts included. */
    const allIds = store
      .listDir(SESSIONS)
      .pipe(
        Effect.map(
          (names) =>
            new Set([
              ...names.filter((name) => SAFE_ID.test(name)).map((name) => SessionId.make(name)),
              ...entries.keys(),
            ]),
        ),
      );

    /** A Session's meta as on disk; none when it is missing or Spence cannot read it (logged with `why`). */
    const readMeta = (id: SessionId, why: string) =>
      store
        .readVersioned(metaFile(id))
        .pipe(
          Effect.catchTag('StoreError', (error) =>
            Effect.logWarning(`Session ${id} ${why}: ${error.detail}`).pipe(Effect.as(undefined)),
          ),
        );

    /** True once a Session has been persisted on disk (not an unsaved draft). */
    const isKept = (entry: Entry): boolean =>
      entry.lastSeq > 0 ||
      entry.meta.coordinatedStart === true ||
      entry.meta.nativeWorkerId !== undefined;

    const keptMetas = Effect.gen(function* () {
      const metas = yield* Effect.forEach(
        yield* allIds,
        (id): Effect.Effect<ReadonlyArray<SessionMeta>> => {
          const entry = entries.get(id);
          // A draft with no events is not kept yet.
          if (entry !== undefined) {
            return Effect.succeed(isKept(entry) ? [entry.meta] : []);
          }
          return readMeta(id, 'is not listed').pipe(
            Effect.map((meta) => (meta === undefined ? [] : [meta])),
          );
        },
      );
      return metas.flat();
    });

    const list = (projectId: ProjectId) =>
      lock(
        keptMetas.pipe(
          Effect.map((metas) => {
            const children = workerSummariesByParent(metas);
            return metas
              .filter((meta) => meta.projectId === projectId && meta.parentSessionId === undefined)
              .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
              .map((meta) => toSummary(meta, workerDescendants(children, meta.id)));
          }),
        ),
      );

    const listAll = lock(keptMetas);

    const ensureWorker = (
      meta: SessionMeta & { readonly parentSessionId: SessionId },
      nativeWorkerId: string,
      parentContextId: AgentContextId,
    ) =>
      lock(
        Effect.gen(function* () {
          const existing = (yield* keptMetas).find(
            (candidate) =>
              candidate.parentSessionId === meta.parentSessionId &&
              candidate.nativeWorkerId === nativeWorkerId &&
              candidate.nativeWorkerParentContextId === parentContextId,
          );
          if (existing !== undefined) return existing;
          const occupied = yield* loadOrDie(meta.id).pipe(
            Effect.map(() => true),
            Effect.catchTag('SessionError', () => Effect.succeed(false)),
          );
          if (occupied) {
            return yield* new SessionError({
              reason: 'Busy',
              detail: `Session ${meta.id} already exists`,
            });
          }
          const worker = {
            ...meta,
            workerKind: 'native' as const,
            nativeWorkerId,
            nativeWorkerParentContextId: parentContextId,
          };
          const entry: Entry = {
            meta: worker,
            lastSeq: 0,
            stored: [],
            pending: [],
            metaDirty: true,
            fold: createMutableStatusFold(),
          };
          yield* write(worker.id, entry);
          entries.set(worker.id, entry);
          return worker;
        }),
      );

    const relocateOne = Effect.fnUntraced(function* (
      id: SessionId,
      isOldFolder: (cwd: string) => boolean,
      to: string,
    ) {
      const entry = entries.get(id);
      if (entry !== undefined) {
        if (!isOldFolder(entry.meta.cwd)) return;
        entry.meta = { ...entry.meta, cwd: to };
        // A draft is written with its first event, already in the new folder.
        if (!isKept(entry)) return;
        entry.metaDirty = true;
        return yield* write(id, entry);
      }
      const meta = yield* readMeta(id, 'is not relocated');
      if (meta === undefined || !isOldFolder(meta.cwd)) return;
      yield* store.writeVersioned(metaFile(id), { ...meta, cwd: to });
    });

    const relocate = (isOldFolder: (cwd: string) => boolean, to: string) =>
      lock(
        allIds.pipe(
          Effect.flatMap((ids) =>
            Effect.forEach(ids, (id) => relocateOne(id, isOldFolder, to), { discard: true }),
          ),
        ),
      );

    const clearCustomGroupOne = Effect.fnUntraced(function* (
      id: SessionId,
      projectId: ProjectId,
      groupId: CustomGroupId,
    ) {
      const entry = entries.get(id);
      if (entry !== undefined) {
        if (entry.meta.projectId !== projectId || entry.meta.customGroupId !== groupId) return;
        const { customGroupId: _cleared, ...rest } = entry.meta;
        entry.meta = rest;
        if (!isKept(entry)) return;
        entry.metaDirty = true;
        return yield* write(id, entry);
      }
      const meta = yield* readMeta(id, 'custom group is not cleared');
      if (meta === undefined || meta.projectId !== projectId || meta.customGroupId !== groupId) {
        return;
      }
      const { customGroupId: _cleared, ...rest } = meta;
      yield* store.writeVersioned(metaFile(id), rest);
    });

    const clearCustomGroup = (projectId: ProjectId, groupId: CustomGroupId) =>
      lock(
        allIds.pipe(
          Effect.flatMap((ids) =>
            Effect.forEach(ids, (id) => clearCustomGroupOne(id, projectId, groupId), {
              discard: true,
            }),
          ),
        ),
      );

    const updateMeta = (id: SessionId, change: (meta: SessionMeta) => SessionMeta) =>
      lock(
        Effect.gen(function* () {
          const entry = yield* loadOrDie(id);
          entry.meta = change(entry.meta);
          // A draft is written with its first event.
          if (isKept(entry)) entry.metaDirty = true;
        }),
      );

    const remove = (id: SessionId) =>
      lock(
        Effect.gen(function* () {
          entries.delete(id);
          if (SAFE_ID.test(id)) yield* store.removeDir(sessionDir(id));
        }),
      );

    const meta = get;

    const listHandoffAttempts = (id: SessionId) =>
      lock(
        Effect.gen(function* () {
          if (!SAFE_ID.test(id)) return [];
          const data = yield* store
            .readVersioned(handoffsFile(id))
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning(`Session ${id} handoffs: ${error.detail}`).pipe(
                  Effect.as({ attempts: [] } satisfies HandoffAttemptsData),
                ),
              ),
            );
          return data.attempts;
        }),
      );

    const saveHandoffAttempt = (id: SessionId, attempt: HandoffAttempt) =>
      lock(
        Effect.gen(function* () {
          yield* loadOrDie(id);
          const existing = yield* store
            .readVersioned(handoffsFile(id))
            .pipe(
              Effect.catch(() => Effect.succeed({ attempts: [] } satisfies HandoffAttemptsData)),
            );
          const filtered = existing.attempts.filter((item) => item.id !== attempt.id);
          yield* store
            .writeVersioned(handoffsFile(id), { attempts: [attempt, ...filtered] })
            .pipe(Effect.orDie);
        }),
      );

    const feedbackFile = 'feedback.jsonl';
    const appendFeedback = (entry: FeedbackEntry) =>
      lock(
        store
          .appendLines(feedbackFile, FeedbackEntry, [entry])
          .pipe(Effect.as(path.join(store.root, feedbackFile))),
      );

    const isKeptById = (id: SessionId) =>
      lock(
        Effect.gen(function* () {
          if (!SAFE_ID.test(id)) return false;
          const entry = entries.get(id);
          if (entry !== undefined) return isKept(entry);
          const meta = yield* readMeta(id, 'draft check');
          return meta !== undefined;
        }),
      );

    const saveComposerDraft = (id: SessionId, draft: ComposerDraft | undefined) =>
      lock(
        Effect.gen(function* () {
          if (!SAFE_ID.test(id)) return;
          const entry = entries.get(id);
          const kept =
            entry !== undefined ? isKept(entry) : (yield* readMeta(id, 'draft save')) !== undefined;
          if (!kept) return;
          yield* store
            .writeVersioned(composerDraftFile(id), { draft: draft ?? null })
            .pipe(Effect.orDie);
        }),
      );

    const loadComposerDrafts = lock(
      Effect.gen(function* () {
        const metas = yield* keptMetas;
        const result = new Map<SessionId, ComposerDraft>();
        for (const meta of metas) {
          if (!SAFE_ID.test(meta.id)) continue;
          const data = yield* store
            .readVersioned(composerDraftFile(meta.id))
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning(`Session ${meta.id} composer draft: ${error.detail}`).pipe(
                  Effect.as({ draft: null } satisfies ComposerDraftData),
                ),
              ),
            );
          if (data.draft !== null) {
            result.set(meta.id, data.draft);
          }
        }
        return result;
      }),
    );

    return SessionStore.of({
      coordination,
      workflowBaselinePath: (id, turn) =>
        SAFE_ID.test(id) && SAFE_ID.test(turn)
          ? path.join(store.root, sessionDir(id), 'workflow-baselines', turn)
          : undefined,
      checkpointsDir: (id) =>
        SAFE_ID.test(id) ? path.join(store.root, sessionDir(id), 'checkpoints') : undefined,
      truncateTranscript,
      createDraft,
      keepDraft,
      hasCoordinationEvent,
      ensureWorker,
      append,
      setOptions,
      flush,
      replay,
      statusFold,
      get,
      addAcpSession,
      startContext,
      setMemoryLost,
      list,
      listAll,
      relocate,
      clearCustomGroup,
      updateMeta,
      remove,
      meta,
      saveHandoffAttempt,
      listHandoffAttempts,
      appendFeedback,
      isKept: isKeptById,
      saveComposerDraft,
      loadComposerDrafts,
    });
  }),
);

/**
 * The SessionStore over `<userData>/spence/`. Provide this one layer wherever main needs `SessionStore` (handlers,
 * Projects relocating Sessions) so they share one instance and its in-memory Sessions.
 */
export const layerSessionStoreLive = layerSessionStore.pipe(Layer.provide(layerStoreUserData));
