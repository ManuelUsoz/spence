import { describe, expect, it } from '@effect/vitest';
import { Effect, Exit } from 'effect';
import { Sessions } from './sessions';
import { SessionStore } from './session-store';
import { text, untilTurnEnd, withSessions } from './sessions-spec-fakes';

describe('Sessions pinning', () => {
  it.live('persists pinned on SessionMeta and exposes it on SessionSummary', () =>
    withSessions((projectId) =>
      Effect.gen(function* () {
        const sessions = yield* Sessions;
        const store = yield* SessionStore;
        const id = yield* sessions.create(projectId);
        yield* sessions.prompt(id, text('hello'));
        yield* untilTurnEnd(sessions.events(id));

        expect((yield* sessions.list(projectId))[0]?.pinned).toBeUndefined();

        yield* sessions.setPinned(id, true);
        expect((yield* store.get(id)).pinned).toBe(true);
        expect((yield* sessions.list(projectId))[0]?.pinned).toBe(true);

        yield* sessions.setPinned(id, false);
        expect((yield* store.get(id)).pinned).toBeUndefined();
        expect((yield* sessions.list(projectId))[0]?.pinned).toBeUndefined();
      }),
    ),
  );

  it.live('clears pinned when archiving a pinned Session', () =>
    withSessions((projectId) =>
      Effect.gen(function* () {
        const sessions = yield* Sessions;
        const store = yield* SessionStore;
        const id = yield* sessions.create(projectId);
        yield* sessions.prompt(id, text('hello'));
        yield* untilTurnEnd(sessions.events(id));

        yield* sessions.setPinned(id, true);
        expect((yield* sessions.list(projectId))[0]?.pinned).toBe(true);

        yield* sessions.archive(id);
        expect((yield* store.get(id)).pinned).toBeUndefined();
        expect((yield* sessions.list(projectId))[0]?.pinned).toBeUndefined();

        yield* sessions.unarchive(id);
        expect((yield* sessions.list(projectId))[0]?.pinned).toBeUndefined();
      }),
    ),
  );

  it.live('creates a Fork unpinned when forking a pinned Session', () =>
    withSessions((projectId) =>
      Effect.gen(function* () {
        const sessions = yield* Sessions;
        const id = yield* sessions.create(projectId);
        yield* sessions.prompt(id, text('hello'));
        yield* untilTurnEnd(sessions.events(id));

        yield* sessions.setPinned(id, true);
        const before = (yield* sessions.list(projectId)).find((s) => s.id === id);
        expect(before).toBeDefined();
        const prepared = yield* sessions.prepareHandoff({
          sessionId: id,
          kind: 'fork',
          targetAgentId: before!.agentId,
        });
        const result = yield* sessions.executeHandoff({
          sessionId: id,
          kind: 'fork',
          targetAgentId: before!.agentId,
          endpoint: prepared.endpoint,
          summary: prepared.summary,
          selectedImageIds: [],
        });

        expect(result._tag).toBe('committed');
        const forkId = result._tag === 'committed' ? result.forkSessionId : undefined;
        expect(forkId).toBeDefined();

        const listed = yield* sessions.list(projectId);
        const source = listed.find((s) => s.id === id);
        const fork = listed.find((s) => s.id === forkId);
        expect(source?.pinned).toBe(true);
        expect(fork).toBeDefined();
        expect(fork?.pinned).toBeUndefined();
      }),
    ),
  );

  it.live('rejects pinning a Draft Session or an archived Session', () =>
    withSessions((projectId) =>
      Effect.gen(function* () {
        const sessions = yield* Sessions;
        const draftId = yield* sessions.create(projectId);
        const draftExit = yield* Effect.exit(sessions.setPinned(draftId, true));
        expect(Exit.isFailure(draftExit)).toBe(true);

        const keptId = yield* sessions.create(projectId);
        yield* sessions.prompt(keptId, text('hello'));
        yield* untilTurnEnd(sessions.events(keptId));
        yield* sessions.archive(keptId);

        const archivedExit = yield* Effect.exit(sessions.setPinned(keptId, true));
        expect(Exit.isFailure(archivedExit)).toBe(true);
      }),
    ),
  );
});
