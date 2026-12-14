import { Clock, Effect, Layer } from 'effect';
import { TestClock } from 'effect/testing';
import { describe, expect, it } from '@effect/vitest';
import { ProjectId } from '../../src/shared/projects/projects.rpc';
import { SessionId } from '../../src/shared/sessions/sessions.rpc';
import { Settings } from '../settings/settings';
import { SessionStore, type SessionMeta } from './session-store';
import { Sessions } from './sessions';
import {
  AutoCloseWorkers,
  layerAutoCloseWorkers,
  WORKER_IDLE_MINUTE_MS,
} from './auto-close-workers';

type Ts = SessionMeta['lastActivityAt'];
const ts = (n: number): Ts => n;

const projectId = ProjectId.make('proj-1');
const parentId = SessionId.make('parent-1');

const makeMeta = (overrides: {
  readonly id: SessionId;
  readonly lastActivityAt: Ts;
  readonly parentSessionId?: SessionId;
  readonly archivedAt?: Ts;
}): SessionMeta => ({
  id: overrides.id,
  projectId,
  agentId: 'claude' as SessionMeta['agentId'],
  cwd: '/tmp/proj',
  createdAt: ts(1_000),
  lastActivityAt: overrides.lastActivityAt,
  autoTitleIsPlaceholder: false,
  permissionMode: 'auto',
  contexts: [],
  activeContextId: 'ctx-1' as SessionMeta['activeContextId'],
  ...(overrides.parentSessionId === undefined
    ? {}
    : { parentSessionId: overrides.parentSessionId }),
  ...(overrides.archivedAt === undefined ? {} : { archivedAt: overrides.archivedAt }),
});

const runSweep = (options: {
  readonly autoCloseIdleWorkerMinutes: number | null;
  readonly metas: ReadonlyArray<SessionMeta>;
  readonly busyIds?: ReadonlySet<SessionId>;
}) =>
  Effect.gen(function* () {
    const closed: SessionId[] = [];
    const busy = options.busyIds ?? new Set<SessionId>();

    const settingsLayer = Layer.succeed(Settings, {
      get: Effect.succeed({
        autoCloseIdleWorkerMinutes: options.autoCloseIdleWorkerMinutes,
      }),
    } as unknown as typeof Settings.Service);

    const storeLayer = Layer.succeed(SessionStore, {
      listAll: Effect.succeed(options.metas),
    } as unknown as typeof SessionStore.Service);

    const sessionsLayer = Layer.succeed(Sessions, {
      closeIdleWorker: (id: SessionId) =>
        Effect.sync(() => {
          if (busy.has(id)) return false;
          closed.push(id);
          return true;
        }),
    } as unknown as typeof Sessions.Service);

    const layer = layerAutoCloseWorkers.pipe(
      Layer.provide(Layer.mergeAll(settingsLayer, storeLayer, sessionsLayer)),
    );

    yield* Effect.gen(function* () {
      const svc = yield* AutoCloseWorkers;
      yield* svc.sweep;
    }).pipe(Effect.provide(layer));

    return closed;
  });

describe('AutoCloseWorkers', () => {
  it.effect('does nothing when autoCloseIdleWorkerMinutes is null', () =>
    Effect.gen(function* () {
      const worker = SessionId.make('w-idle');
      const closed = yield* runSweep({
        autoCloseIdleWorkerMinutes: null,
        metas: [
          makeMeta({
            id: worker,
            parentSessionId: parentId,
            lastActivityAt: ts(0),
          }),
        ],
      });
      expect(closed).toEqual([]);
    }),
  );

  it.effect('closes only idle non-archived workers older than threshold', () =>
    Effect.gen(function* () {
      const now = 120 * WORKER_IDLE_MINUTE_MS;
      yield* TestClock.adjust(now);
      const current = yield* Clock.currentTimeMillis;
      const oldIdle = SessionId.make('w-old-idle');
      const recent = SessionId.make('w-recent');
      const archived = SessionId.make('w-archived');
      const busy = SessionId.make('w-busy');
      const normalSession = SessionId.make('s-normal');

      const closed = yield* runSweep({
        autoCloseIdleWorkerMinutes: 30,
        busyIds: new Set([busy]),
        metas: [
          makeMeta({
            id: oldIdle,
            parentSessionId: parentId,
            lastActivityAt: ts(current - 31 * WORKER_IDLE_MINUTE_MS),
          }),
          makeMeta({
            id: recent,
            parentSessionId: parentId,
            lastActivityAt: ts(current - 10 * WORKER_IDLE_MINUTE_MS),
          }),
          makeMeta({
            id: archived,
            parentSessionId: parentId,
            archivedAt: ts(current - 5 * WORKER_IDLE_MINUTE_MS),
            lastActivityAt: ts(current - 60 * WORKER_IDLE_MINUTE_MS),
          }),
          makeMeta({
            id: busy,
            parentSessionId: parentId,
            lastActivityAt: ts(current - 45 * WORKER_IDLE_MINUTE_MS),
          }),
          makeMeta({
            id: normalSession,
            lastActivityAt: ts(current - 60 * WORKER_IDLE_MINUTE_MS),
          }),
        ],
      });

      expect(closed).toEqual([oldIdle]);
    }),
  );
});
