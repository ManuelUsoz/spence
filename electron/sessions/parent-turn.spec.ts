import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import { ProjectId, Timestamp } from '../../src/shared/projects/projects.rpc';
import { SessionId, TurnId } from '../../src/shared/sessions/sessions.rpc';
import { resolveWorkerParentTurnId } from '../../src/shared/sessions/worker-parent-turn';
import { AcpSessionId } from '../acp/acpSession';
import { layerStore } from '../store/store';
import { AgentContextId, layerSessionStore, SessionStore, type SessionMeta } from './session-store';

const withRoot = <A, E>(body: (root: string) => Effect.Effect<A, E>) =>
  Effect.acquireRelease(
    Effect.promise(() => mkdtemp(path.join(tmpdir(), 'spence-parent-turn-'))),
    (root) => Effect.promise(() => rm(root, { recursive: true, force: true })),
  ).pipe(Effect.flatMap(body), Effect.scoped);

const run = <A, E>(root: string, body: Effect.Effect<A, E, SessionStore>) =>
  body.pipe(Effect.provide(layerSessionStore.pipe(Layer.provide(layerStore(root)))), Effect.scoped);

const projectId = ProjectId.make('project-1');

const makeMeta = (id: string, overrides: Partial<SessionMeta> = {}): SessionMeta => {
  const activeContextId = AgentContextId.make('ctx-1');
  const agentId = overrides.agentId ?? AgentId.make('claude');
  return {
    id: SessionId.make(id),
    projectId,
    cwd: '/work/project',
    agentId,
    autoTitleIsPlaceholder: false,
    createdAt: Timestamp.make(1000),
    lastActivityAt: Timestamp.make(1000),
    activeContextId,
    contexts: [
      {
        id: activeContextId,
        agentId,
        acpSessionIds: [],
        createdAt: Timestamp.make(1000),
      },
    ],
    permissionMode: 'ask',
    ...overrides,
  };
};

describe('parentTurnId persistence and fallback', () => {
  it.effect('persists optional parentTurnId on SessionMeta across SessionStore restart', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const parentId = SessionId.make('parent-1');
        const workerId = SessionId.make('worker-1');
        const turnId = TurnId.make('turn-2');

        yield* run(
          root,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            yield* store.createDraft(makeMeta(parentId));
            yield* store.createDraft(
              makeMeta(workerId, {
                parentSessionId: parentId,
                parentTurnId: turnId,
                workerKind: 'owned',
              }),
            );
            yield* store.append(workerId, [
              {
                _tag: 'TurnStarted',
                turnId: TurnId.make('worker-turn-1'),
                permissionMode: 'ask',
              },
            ]);
          }),
        );

        const reloaded = yield* run(
          root,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            const all = yield* store.listAll;
            return all.find((m) => m.id === workerId);
          }),
        );

        expect(reloaded?.parentSessionId).toBe(parentId);
        expect(reloaded?.parentTurnId).toBe(turnId);
      }),
    ),
  );

  it.effect('persists parentTurnId on native Workers created via ensureWorker', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const parentId = SessionId.make('parent-native');
        const workerId = SessionId.make('worker-native');
        const turnId = TurnId.make('turn-native-1');
        const parentCtx = AgentContextId.make('parent-ctx-1');
        const nativeId = AcpSessionId.make('acp-sub-1');

        yield* run(
          root,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            yield* store.createDraft(makeMeta(parentId, { activeContextId: parentCtx }));
            yield* store.ensureWorker(
              {
                ...makeMeta(workerId, { parentTurnId: turnId }),
                parentSessionId: parentId,
              },
              nativeId,
              parentCtx,
            );
          }),
        );

        const reloaded = yield* run(
          root,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            const all = yield* store.listAll;
            return all.find((m) => m.id === workerId);
          }),
        );

        expect(reloaded?.parentTurnId).toBe(turnId);
      }),
    ),
  );

  it.effect('prefers explicit parentTurnId over timestamp matching', () =>
    Effect.sync(() => {
      const t1 = TurnId.make('turn-1');
      const t2 = TurnId.make('turn-2');
      const resolved = resolveWorkerParentTurnId({ parentTurnId: t1, createdAt: 2500 }, [
        { turnId: t1, startedAt: 1000, endedAt: 1500 },
        { turnId: t2, startedAt: 2000, endedAt: 3000 },
      ]);
      expect(resolved).toBe(t1);
    }),
  );

  it.effect(
    'falls back to timestamp-interval matching for legacy Workers without parentTurnId',
    () =>
      Effect.sync(() => {
        const t1 = TurnId.make('turn-1');
        const t2 = TurnId.make('turn-2');
        const turns = [
          { turnId: t1, startedAt: 1000, endedAt: 1500 },
          { turnId: t2, startedAt: 2000, endedAt: null },
        ];

        expect(resolveWorkerParentTurnId({ createdAt: 1200 }, turns)).toBe(t1);
        expect(resolveWorkerParentTurnId({ createdAt: 2400 }, turns)).toBe(t2);
      }),
  );

  it.effect('falls back to null (Session root) when no Turn interval matches', () =>
    Effect.sync(() => {
      const t1 = TurnId.make('turn-1');
      const turns = [{ turnId: t1, startedAt: 1000, endedAt: 1500 }];

      expect(resolveWorkerParentTurnId({ createdAt: 500 }, turns)).toBeNull();
      expect(resolveWorkerParentTurnId({ createdAt: 2000 }, turns)).toBeNull();
      expect(resolveWorkerParentTurnId({}, turns)).toBeNull();
    }),
  );
});
