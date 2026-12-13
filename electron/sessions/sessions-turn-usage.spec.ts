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

describe('TurnUsage accounting in Sessions', () => {
  it.live(
    'records positive, zero, omitted, reset, currency-mismatch, failed, and cancelled TurnUsage',
    () =>
      withSessions((project) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const id = yield* sessions.create(project);

          let seq = 0;

          // Turn 1: fresh session, positive tokens + cached read/write + cumulative cost $0.05
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              usage: {
                inputTokens: 1000,
                outputTokens: 250,
                cachedReadTokens: 300,
                cachedWriteTokens: 100,
                thoughtTokens: 50,
                totalTokens: 1250,
              },
              cost: { amount: 0.05, currency: 'USD' },
            }),
          );
          const t1Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t1Events).at(-1) ?? seq;
          const t1Ended = lastTurnEnded(transcript(t1Events));
          expect(t1Ended).toMatchObject({
            _tag: 'TurnEnded',
            outcome: { _tag: 'done' },
            usage: {
              inputTokens: 1000,
              outputTokens: 250,
              cachedTokens: 400,
              thoughtTokens: 50,
              totalTokens: 1250,
              cost: { amount: 0.05, currency: 'USD' },
            },
          });

          // Turn 2: consecutive Turn, cumulative cost $0.08 -> delta $0.03
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              usage: { inputTokens: 200, outputTokens: 100 },
              cost: { amount: 0.08, currency: 'USD' },
            }),
          );
          const t2Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t2Events).at(-1) ?? seq;
          expect(lastTurnEnded(transcript(t2Events))).toMatchObject({
            _tag: 'TurnEnded',
            usage: {
              inputTokens: 200,
              outputTokens: 100,
              cost: { amount: 0.03, currency: 'USD' },
            },
          });

          // Turn 3: verified zero delta (usage_update arrives with unchanged cumulative cost $0.08) + zero tokens
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              usage: { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0 },
              cost: { amount: 0.08, currency: 'USD' },
            }),
          );
          const t3Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t3Events).at(-1) ?? seq;
          expect(lastTurnEnded(transcript(t3Events))).toMatchObject({
            _tag: 'TurnEnded',
            usage: {
              inputTokens: 0,
              outputTokens: 0,
              cachedTokens: 0,
              cost: { amount: 0, currency: 'USD' },
            },
          });

          // Turn 4: NO usage_update arrives -> cost must be omitted (not a stale $0.00)
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              usage: { inputTokens: 150 },
            }),
          );
          const t4Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t4Events).at(-1) ?? seq;
          const t4Ended = lastTurnEnded(transcript(t4Events));
          expect(t4Ended?._tag === 'TurnEnded' ? t4Ended.usage : undefined).toEqual({
            inputTokens: 150,
          });

          // Turn 5: counter reset ($0.08 -> $0.02) -> cost omitted, tokens kept
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              usage: { inputTokens: 300 },
              cost: { amount: 0.02, currency: 'USD' },
            }),
          );
          const t5Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t5Events).at(-1) ?? seq;
          const t5Ended = lastTurnEnded(transcript(t5Events));
          expect(t5Ended?._tag === 'TurnEnded' ? t5Ended.usage : undefined).toEqual({
            inputTokens: 300,
          });

          // Turn 6: after reset, cumulative $0.02 -> $0.06 derives delta $0.04
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              cost: { amount: 0.06, currency: 'USD' },
            }),
          );
          const t6Events = yield* untilTurnEnd(events(id, seq));
          const t6Ended = lastTurnEnded(transcript(t6Events));
          expect(t6Ended?._tag === 'TurnEnded' ? t6Ended.usage : undefined).toEqual({
            cost: { amount: 0.04, currency: 'USD' },
          });
        }),
      ),
    60_000,
  );

  it.live(
    'omits cost on currency mismatch and preserves partial TurnUsage on failed and cancelled Turns',
    () =>
      withSessions((project) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const id = yield* sessions.create(project);

          let seq = 0;

          // Turn 1: baseline in USD
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              cost: { amount: 0.05, currency: 'USD' },
            }),
          );
          const t1Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t1Events).at(-1) ?? seq;

          // Turn 2: currency mismatch (USD -> EUR) -> cost omitted
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              usage: { outputTokens: 40 },
              cost: { amount: 0.1, currency: 'EUR' },
            }),
          );
          const t2Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t2Events).at(-1) ?? seq;
          const t2Ended = lastTurnEnded(transcript(t2Events));
          expect(t2Ended?._tag === 'TurnEnded' ? t2Ended.usage : undefined).toEqual({
            outputTokens: 40,
          });

          // Turn 3: failed Turn with partial cost accounting (EUR 0.10 -> EUR 0.12)
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              cost: { amount: 0.12, currency: 'EUR' },
              fail: 'boom',
            }),
          );
          const t3Events = yield* untilTurnEnd(events(id, seq));
          seq = seqs(t3Events).at(-1) ?? seq;
          const t3Ended = lastTurnEnded(transcript(t3Events));
          expect(t3Ended).toMatchObject({
            _tag: 'TurnEnded',
            outcome: { _tag: 'failed' },
            usage: {
              cost: { amount: 0.02, currency: 'EUR' },
            },
          });

          // Turn 4: cancelled Turn with partial token accounting
          yield* sessions.prompt(
            id,
            turnUsageCommand({
              usage: { inputTokens: 80, outputTokens: 12 },
              stopReason: 'cancelled',
            }),
          );
          const t4Events = yield* untilTurnEnd(events(id, seq));
          const t4Ended = lastTurnEnded(transcript(t4Events));
          expect(t4Ended).toMatchObject({
            _tag: 'TurnEnded',
            outcome: { _tag: 'cancelled' },
            usage: {
              inputTokens: 80,
              outputTokens: 12,
            },
          });
        }),
      ),
    60_000,
  );

  it.live(
    'replays saved TurnUsage from Transcript and omits unbracketed cumulative cost on resumed Session',
    () =>
      Effect.gen(function* () {
        const root = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), 'spence-usage-')));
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
              yield* sessions.prompt(
                id,
                turnUsageCommand({
                  usage: { inputTokens: 500, outputTokens: 120 },
                  cost: { amount: 0.05, currency: 'USD' },
                }),
              );
              yield* untilTurnEnd(events(id));
              return id;
            }),
          );

          // Reopen in a fresh app run: Transcript replays Turn 1 usage,
          // and first Turn after resume omits unbracketed cumulative cost.
          yield* runOnRoot((project) =>
            Effect.gen(function* () {
              const sessions = yield* Sessions;
              yield* sessions.setTabs(workspaceFor(project, [sessionId], sessionId));
              const replayed = yield* untilTurnEnd(events(sessionId));
              const replayedTurn1 = lastTurnEnded(transcript(replayed));
              expect(replayedTurn1).toMatchObject({
                _tag: 'TurnEnded',
                usage: {
                  inputTokens: 500,
                  outputTokens: 120,
                  cost: { amount: 0.05, currency: 'USD' },
                },
              });

              const startSeq = seqs(replayed).at(-1) ?? 0;
              yield* sessions.prompt(
                sessionId,
                turnUsageCommand({
                  usage: { inputTokens: 100 },
                  cost: { amount: 0.12, currency: 'USD' },
                }),
              );
              const resumedT1 = yield* untilTurnEnd(events(sessionId, startSeq));
              const resumedT1Seq = seqs(resumedT1).at(-1) ?? startSeq;
              const resumedT1Ended = lastTurnEnded(transcript(resumedT1));
              expect(
                resumedT1Ended?._tag === 'TurnEnded' ? resumedT1Ended.usage : undefined,
              ).toEqual({ inputTokens: 100 });

              // Second Turn after resume IS bracketed ($0.12 -> $0.17 => $0.05)
              yield* sessions.prompt(
                sessionId,
                turnUsageCommand({
                  cost: { amount: 0.17, currency: 'USD' },
                }),
              );
              const resumedT2 = yield* untilTurnEnd(events(sessionId, resumedT1Seq));
              const resumedT2Ended = lastTurnEnded(transcript(resumedT2));
              expect(
                resumedT2Ended?._tag === 'TurnEnded' ? resumedT2Ended.usage : undefined,
              ).toEqual({ cost: { amount: 0.05, currency: 'USD' } });
            }),
          );
        } finally {
          yield* Effect.promise(() => rm(root, { recursive: true, force: true }));
        }
      }),
    60_000,
  );
});
