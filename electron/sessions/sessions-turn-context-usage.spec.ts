import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer, Option } from 'effect';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type ProjectId } from '../../src/shared/projects/projects.rpc';
import { type TranscriptItem } from '../../src/shared/sessions/sessions.rpc';
import { fakeEntry, installFakeAgent, layerAcpClientWithFakeAgent } from '../acp/acpFakes';
import { type AgentLifetime, layerAgentLifetime } from '../acp/acpLifetime';
import { type AcpClient } from '../acp/acpSessionManager';
import { layerAgents } from '../agents/agents';
import { layerPathSources, makeMergedPathTestLayer } from '../agents/merged-path';
import { makeFakeBrowserHost } from '../browser/browser-host-fake';
import { layerBrowserService } from '../browser/browser-service';
import { FolderPicker, Folders } from '../projects/folders';
import { layerProjects, Projects } from '../projects/projects';
import { layerRemembered } from '../settings/remembered';
import { layerSettings, WindowSettings } from '../settings/settings';
import { layerStore, type Store } from '../store/store';
import { layerDeleteQueue } from './delete-queue';
import { AgentCatalog, makeAgentCatalog } from './session-agent';
import { layerSessionStore, type SessionStore } from './session-store';
import { layerSessions, Sessions } from './sessions';
import {
  events,
  PROJECT_FOLDER,
  seqs,
  text,
  transcript,
  untilTurnEnd,
  withSessions,
  workspaceFor,
} from './sessions-spec-fakes';

const turnUsageCommand = (spec: Record<string, unknown>) =>
  text(`turn-usage:${JSON.stringify(spec)}`);

const lastTurnEnded = (items: ReadonlyArray<TranscriptItem>) =>
  [...items].reverse().find((item) => item._tag === 'TurnEnded');

describe('Turn contextUsage pair in Sessions', () => {
  it.live(
    'pairs fresh pre-Turn and last mid-Turn readings, and omits on missing report, compaction, or model change',
    () =>
      withSessions((project) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const id = yield* sessions.create(project);

          let seq = 0;

          // Turn 1: no pre-Turn reading -> contextUsage must be omitted
          yield* sessions.prompt(id, turnUsageCommand({ used: 10_000, size: 200_000 }));
          const t1Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t1Events).at(-1) ?? seq;
          const t1Ended = lastTurnEnded(transcript(t1Events));
          expect(t1Ended?._tag === 'TurnEnded' ? t1Ended.contextUsage : undefined).toBeUndefined();

          // Turn 2: fresh pre-Turn (10k/200k) + multiple mid-Turn updates -> pairs with LAST report (18k/200k)
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              usageUpdates: [
                { used: 12_500, size: 200_000 },
                { used: 18_000, size: 200_000 },
              ],
            }),
          );
          const t2Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t2Events).at(-1) ?? seq;
          const t2Ended = lastTurnEnded(transcript(t2Events));
          expect(t2Ended?._tag === 'TurnEnded' ? t2Ended.contextUsage : undefined).toEqual({
            before: { used: 10_000, capacity: 200_000 },
            after: { used: 18_000, capacity: 200_000 },
          });

          // Turn 3: NO usage_update during Turn -> omitted (carried-forward reading alone != zero growth)
          yield* sessions.prompt(id, turnUsageCommand({ usage: { inputTokens: 50 } }));
          const t3Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t3Events).at(-1) ?? seq;
          const t3Ended = lastTurnEnded(transcript(t3Events));
          expect(t3Ended?._tag === 'TurnEnded' ? t3Ended.contextUsage : undefined).toBeUndefined();

          // Turn 4: Compaction intervenes during Turn, even with a fresh post-compaction report -> omitted
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              compaction: true,
              used: 6_000,
              size: 200_000,
            }),
          );
          const t4Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t4Events).at(-1) ?? seq;
          const t4Ended = lastTurnEnded(transcript(t4Events));
          expect(t4Ended?._tag === 'TurnEnded' ? t4Ended.contextUsage : undefined).toBeUndefined();

          // Turn 5: Fresh post-compaction pre-Turn (6k/200k) + fresh mid-Turn report (9k/200k) -> paired
          yield* sessions.prompt(id, turnUsageCommand({ used: 9_000, size: 200_000 }));
          const t5Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t5Events).at(-1) ?? seq;
          const t5Ended = lastTurnEnded(transcript(t5Events));
          expect(t5Ended?._tag === 'TurnEnded' ? t5Ended.contextUsage : undefined).toEqual({
            before: { used: 6_000, capacity: 200_000 },
            after: { used: 9_000, capacity: 200_000 },
          });

          // Turn 6: Model changes mid-Turn -> omitted even with a fresh usage_update
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              modelChange: 'model-b',
              used: 11_000,
              size: 200_000,
            }),
          );
          const t6Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t6Events).at(-1) ?? seq;
          const t6Ended = lastTurnEnded(transcript(t6Events));
          expect(t6Ended?._tag === 'TurnEnded' ? t6Ended.contextUsage : undefined).toBeUndefined();

          // Turn 7: Count-only readings (non-positive capacity) also pair when both are fresh
          yield* sessions.prompt(id, turnUsageCommand({ used: 14_000, size: 0 }));
          const t7Events = yield* untilTurnEnd(events(id, seq));
          const t7Ended = lastTurnEnded(transcript(t7Events));
          expect(t7Ended?._tag === 'TurnEnded' ? t7Ended.contextUsage : undefined).toEqual({
            before: { used: 11_000, capacity: 200_000 },
            after: { used: 14_000 },
          });
        }),
      ),
    60_000,
  );

  it.live(
    'replays saved contextUsage from Transcript and omits stale historical pre-Turn reading on reopen',
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), 'spence-ctx-pair-')));
        const install = yield* installFakeAgent;

        const runOnRoot = <A, E>(
          body: (
            project: ProjectId,
          ) => Effect.Effect<
            A,
            E,
            Sessions | Projects | AgentLifetime | AcpClient | SessionStore | Store
          >,
        ) =>
          Effect.gen(function* () {
            const store = layerStore(root);
            const sessionStore = layerSessionStore.pipe(Layer.provide(store));
            const projects = layerProjects.pipe(
              Layer.provide(sessionStore),
              Layer.provide(store),
              Layer.provide(
                Layer.succeed(Folders, {
                  platform: process.platform,
                  realPath: (folder) => Effect.succeed(Option.some(folder)),
                  exists: () => Effect.succeed(true),
                }),
              ),
              Layer.provide(
                Layer.succeed(FolderPicker, { pick: Effect.succeed(Option.some(PROJECT_FOLDER)) }),
              ),
            );
            const remembered = layerRemembered.pipe(Layer.provide(store));
            const settings = layerSettings.pipe(
              Layer.provide(remembered),
              Layer.provide(
                Layer.succeed(WindowSettings, {
                  applyTheme: () => Effect.void,
                  applyLanguage: () => Effect.void,
                }),
              ),
              Layer.provide(store),
            );
            const acpClient = layerAcpClientWithFakeAgent(install);
            const agentsLayer = layerAgents.pipe(
              Layer.provide(makeMergedPathTestLayer(install.bin)),
              Layer.provide(layerPathSources),
            );
            const deleteQueue = layerDeleteQueue.pipe(
              Layer.provide(Layer.mergeAll(store, acpClient)),
            );
            const full = layerSessions.pipe(
              Layer.provideMerge(projects),
              Layer.provideMerge(sessionStore),
              Layer.provideMerge(remembered),
              Layer.provideMerge(deleteQueue),
              Layer.provideMerge(store),
              Layer.provide(settings),
              Layer.provide(agentsLayer),
              Layer.provideMerge(layerAgentLifetime.pipe(Layer.provideMerge(acpClient))),
              Layer.provide(
                layerBrowserService.pipe(
                  Layer.provide(makeFakeBrowserHost().layer),
                  Layer.provide(settings),
                ),
              ),
              Layer.provide(
                Layer.succeed(AgentCatalog, makeAgentCatalog([fakeEntry(['--resume'])])),
              ),
            );
            return yield* Effect.scoped(
              Effect.gen(function* () {
                const p = yield* Projects;
                const existing = yield* p.list;
                const project = existing[0] ?? (yield* p.add);
                if (project === null) return yield* Effect.die('picker returned null');
                return yield* body(project.id);
              }).pipe(Effect.provide(full)),
            );
          });

        try {
          const sessionId = yield* runOnRoot((project) =>
            Effect.gen(function* () {
              const sessions = yield* Sessions;
              const id = yield* sessions.create(project);

              // Turn 1: establishes fresh baseline (10k/200k)
              let seq = 0;
              yield* sessions.prompt(id, turnUsageCommand({ used: 10_000, size: 200_000 }));
              const t1Events = yield* untilTurnEnd(events(id, seq));
              seq = seqs(t1Events).at(-1) ?? seq;

              // Turn 2: produces comparable pair (10k -> 15k)
              yield* sessions.prompt(id, turnUsageCommand({ used: 15_000, size: 200_000 }));
              yield* untilTurnEnd(events(id, seq));
              return id;
            }),
          );

          // Reopen from disk in a fresh runtime
          yield* runOnRoot((project) =>
            Effect.gen(function* () {
              const sessions = yield* Sessions;
              yield* sessions.setTabs(workspaceFor(project, [sessionId], sessionId));
              const replayed1 = yield* untilTurnEnd(events(sessionId));
              const seq1 = seqs(replayed1).at(-1) ?? 0;
              const replayed2 = yield* untilTurnEnd(events(sessionId, seq1));
              const replayedTurn1 = lastTurnEnded(transcript(replayed1));
              const replayedTurn2 = lastTurnEnded(transcript(replayed2));

              expect(
                replayedTurn1?._tag === 'TurnEnded' ? replayedTurn1.contextUsage : undefined,
              ).toBeUndefined();
              expect(
                replayedTurn2?._tag === 'TurnEnded' ? replayedTurn2.contextUsage : undefined,
              ).toEqual({
                before: { used: 10_000, capacity: 200_000 },
                after: { used: 15_000, capacity: 200_000 },
              });

              // First Turn after reopen: pre-Turn reading is historical (stale), so pair is omitted
              let seq = seqs(replayed2).at(-1) ?? seq1;
              yield* sessions.prompt(sessionId, turnUsageCommand({ used: 20_000, size: 200_000 }));
              const t3Events = yield* untilTurnEnd(events(sessionId, seq));
              seq = seqs(t3Events).at(-1) ?? seq;
              const t3Ended = lastTurnEnded(transcript(t3Events));
              expect(
                t3Ended?._tag === 'TurnEnded' ? t3Ended.contextUsage : undefined,
              ).toBeUndefined();

              // Second Turn after reopen: pre-Turn reading (20k) is now fresh -> paired!
              yield* sessions.prompt(sessionId, turnUsageCommand({ used: 25_000, size: 200_000 }));
              const t4Events = yield* untilTurnEnd(events(sessionId, seq));
              const t4Ended = lastTurnEnded(transcript(t4Events));
              expect(t4Ended?._tag === 'TurnEnded' ? t4Ended.contextUsage : undefined).toEqual({
                before: { used: 20_000, capacity: 200_000 },
                after: { used: 25_000, capacity: 200_000 },
              });
            }),
          );
        } finally {
          yield* Effect.promise(() => rm(root, { recursive: true, force: true }));
        }
      }),
    60_000,
  );
});
