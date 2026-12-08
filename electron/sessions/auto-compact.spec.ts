import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer, Stream } from 'effect';
import { TestClock } from 'effect/testing';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import { ProjectId, Timestamp } from '../../src/shared/projects/projects.rpc';
import { SessionId } from '../../src/shared/sessions/sessions.rpc';
import { DEFAULT_PULL_REQUEST_SETTINGS } from '../../src/shared/settings/settings.rpc';
import { Settings } from '../settings/settings';
import { AutoCompact, layerAutoCompact, MINUTE_MS } from './auto-compact';
import { AgentContextId, type SessionMeta, SessionStore } from './session-store';
import { Sessions } from './sessions';

const makeMeta = (overrides: Partial<SessionMeta> & { readonly id: SessionId }): SessionMeta => ({
  projectId: ProjectId.make('proj-1'),
  cwd: '/tmp/proj',
  agentId: AgentId.make('claude'),
  autoTitleIsPlaceholder: true,
  createdAt: Timestamp.make(0),
  lastActivityAt: Timestamp.make(0),
  activeContextId: AgentContextId.make('ctx-1'),
  contexts: [],
  permissionMode: 'auto',
  contextUsage: { used: 50_000, capacity: 200_000 },
  ...overrides,
});

const runAutoCompact = (options: {
  readonly autoCompactIdleMinutes: number | null;
  readonly now: number;
  readonly metas: ReadonlyArray<SessionMeta>;
  readonly eligible?: ReadonlySet<SessionId>;
}) => {
  const compacted: SessionId[] = [];
  const settingsLayer = Layer.succeed(Settings, {
    get: Effect.succeed({
      language: 'system' as const,
      theme: 'system' as const,
      notifications: true,
      sendMode: 'queue' as const,
      projectOrder: { by: 'lastUsed' as const, direction: 'desc' as const },
      crossProjectAccess: [],
      browserAllowedOrigins: [],
      defaultPermissionMode: 'auto' as const,
      defaultAgent: 'claude',
      autoArchiveDays: null,
      autoCompactIdleMinutes: options.autoCompactIdleMinutes,
      subagents: 'workers' as const,
      agents: {},
      pullRequests: DEFAULT_PULL_REQUEST_SETTINGS,
    }),
    update: () => Effect.die('unused'),
    changes: Stream.empty,
  });

  const storeLayer = Layer.succeed(SessionStore, {
    listAll: Effect.succeed(options.metas),
  } as unknown as typeof SessionStore.Service);

  const sessionsLayer = Layer.succeed(Sessions, {
    isEligibleForAutoCompact: (id: SessionId) =>
      Effect.succeed(options.eligible === undefined ? true : options.eligible.has(id)),
    compact: (id: SessionId) =>
      Effect.sync(() => {
        compacted.push(id);
      }),
  } as unknown as typeof Sessions.Service);

  const layer = layerAutoCompact.pipe(
    Layer.provide(Layer.mergeAll(settingsLayer, storeLayer, sessionsLayer)),
  );

  return Effect.gen(function* () {
    yield* TestClock.setTime(options.now);
    compacted.length = 0;
    const svc = yield* AutoCompact;
    yield* svc.sweep;
    return compacted;
  }).pipe(Effect.provide(layer));
};

describe('AutoCompact', () => {
  it.effect('does nothing when autoCompactIdleMinutes is null', () =>
    Effect.gen(function* () {
      const compacted = yield* runAutoCompact({
        autoCompactIdleMinutes: null,
        now: 100 * MINUTE_MS,
        metas: [makeMeta({ id: SessionId.make('s1'), lastActivityAt: Timestamp.make(0) })],
      });
      expect(compacted).toEqual([]);
    }),
  );

  it.effect(
    'compacts only idle, non-archived, eligible sessions with uncompacted context usage',
    () =>
      Effect.gen(function* () {
        const now = 100 * MINUTE_MS;
        const idle = SessionId.make('idle');
        const recent = SessionId.make('recent');
        const archived = SessionId.make('archived');
        const alreadyCompacted = SessionId.make('already-compacted');
        const emptyCtx = SessionId.make('empty-ctx');
        const memoryLost = SessionId.make('memory-lost');
        const ineligible = SessionId.make('ineligible');

        const compacted = yield* runAutoCompact({
          autoCompactIdleMinutes: 30,
          now,
          eligible: new Set([idle, recent, archived, alreadyCompacted, emptyCtx, memoryLost]),
          metas: [
            makeMeta({ id: idle, lastActivityAt: Timestamp.make(now - 31 * MINUTE_MS) }),
            makeMeta({ id: recent, lastActivityAt: Timestamp.make(now - 10 * MINUTE_MS) }),
            makeMeta({
              id: archived,
              lastActivityAt: Timestamp.make(now - 60 * MINUTE_MS),
              archivedAt: Timestamp.make(now - 50 * MINUTE_MS),
            }),
            makeMeta({
              id: alreadyCompacted,
              lastActivityAt: Timestamp.make(now - 60 * MINUTE_MS),
              lastCompactedAt: Timestamp.make(now - 55 * MINUTE_MS),
            }),
            makeMeta({
              id: emptyCtx,
              lastActivityAt: Timestamp.make(now - 60 * MINUTE_MS),
              contextUsage: undefined,
            }),
            makeMeta({
              id: memoryLost,
              lastActivityAt: Timestamp.make(now - 60 * MINUTE_MS),
              memoryLost: true,
            }),
            makeMeta({ id: ineligible, lastActivityAt: Timestamp.make(now - 60 * MINUTE_MS) }),
          ],
        });

        expect(compacted).toEqual([idle]);
      }),
  );
});
