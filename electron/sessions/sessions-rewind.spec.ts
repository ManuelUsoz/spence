import { Effect, Layer } from 'effect';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import { ProjectId, Timestamp } from '../../src/shared/projects/projects.rpc';
import { MessageId, SessionId, TurnId } from '../../src/shared/sessions/sessions.rpc';
import { layerStore } from '../store/store';
import { AgentContextId, layerSessionStore, SessionStore, type SessionMeta } from './session-store';

const tempDirs: Array<string> = [];

const makeTempDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  }
});

const makeMeta = (id: SessionId, cwd: string): SessionMeta => ({
  id,
  projectId: ProjectId.make('proj-1'),
  cwd,
  agentId: AgentId.make('claude'),
  autoTitleIsPlaceholder: false,
  createdAt: Timestamp.make(1000),
  lastActivityAt: Timestamp.make(1000),
  activeContextId: AgentContextId.make('ctx-1'),
  contexts: [
    {
      id: AgentContextId.make('ctx-1'),
      agentId: AgentId.make('claude'),
      acpSessionIds: [],
      createdAt: Timestamp.make(1000),
    },
  ],
  permissionMode: 'auto',
});

describe('SessionStore.truncateTranscript', () => {
  it('flushes pending events, truncates transcript.jsonl, rebuilds fold, increments generation, and survives reload', async () => {
    const root = await makeTempDir('spence-store-rewind-');
    const id = SessionId.make('sess-trunc-1');
    const turn1 = TurnId.make('turn-1');
    const turn2 = TurnId.make('turn-2');
    const layer = layerSessionStore.pipe(Layer.provide(layerStore(root)));

    const truncated = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        yield* store.createDraft(makeMeta(id, root));
        const t1Events = yield* store.append(id, [
          { _tag: 'TurnStarted', turnId: turn1, permissionMode: 'auto' },
          {
            _tag: 'Message',
            id: MessageId.make('m-1'),
            turnId: turn1,
            role: 'user',
            parts: [{ _tag: 'text', text: 'Turn 1' }],
          },
          { _tag: 'TurnEnded', turnId: turn1, outcome: { _tag: 'done' } },
        ]);
        const seqAfterTurn1 = t1Events.at(-1)?.seq ?? 0;

        // Append Turn 2 without flushing (stays pending in memory).
        yield* store.append(id, [
          { _tag: 'TurnStarted', turnId: turn2, permissionMode: 'auto' },
          {
            _tag: 'Message',
            id: MessageId.make('m-2'),
            turnId: turn2,
            role: 'user',
            parts: [{ _tag: 'text', text: 'Turn 2' }],
          },
          { _tag: 'TurnEnded', turnId: turn2, outcome: { _tag: 'done' } },
        ]);

        const res = yield* store.truncateTranscript(id, seqAfterTurn1);
        const fold = yield* store.statusFold(id);
        const meta = yield* store.get(id);
        return { res, fold, meta };
      }).pipe(Effect.provide(layer)),
    );

    expect(truncated.res.generation).toBe(1);
    expect(truncated.res.events).toHaveLength(3);
    expect(truncated.fold.lastTurn?.turnId).toBe(turn1);
    expect(truncated.meta.transcriptGeneration).toBe(1);

    // Reload from a fresh SessionStore instance to verify disk durability.
    const reloaded = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const events = yield* store.replay(id);
        const meta = yield* store.get(id);
        return { events, meta };
      }).pipe(Effect.provide(layerSessionStore.pipe(Layer.provide(layerStore(root))))),
    );

    expect(reloaded.events).toHaveLength(3);
    expect(reloaded.meta.transcriptGeneration).toBe(1);
  });
});
