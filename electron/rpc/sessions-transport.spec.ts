import { IssueKey } from '../../src/shared/issue-trackers/issue-key';
/**
 * `Session.events` over the real MessagePort transport with the production serialization: the stream's items survive
 * `layerSchemaBinary`, which `makeDesktopTestLayer` does not exercise.
 */
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it } from '@effect/vitest';
import { Context, Effect, Layer, Stream } from 'effect';
import { RpcClient, RpcServer } from 'effect/rpc';
import { layerClientProtocol } from '../../src/shared/rpc/message-port-protocol';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import { ProjectId } from '../../src/shared/projects/projects.rpc';
import {
  MessageId,
  SessionError,
  SessionId,
  SessionsRpcs,
  StepId,
  TurnId,
  type SessionStreamItem,
  type SessionSummary,
  type Step,
  type WorkersGraphEvent,
} from '../../src/shared/sessions/sessions.rpc';
import { clientPort, serverPort } from './ipc-fakes';
import { layerIpcServer, RpcPortHandoff } from './ipc-server';

const sessionId = SessionId.make('session-1');
const confirmSessionId = SessionId.make('session-confirm');
const failSessionId = SessionId.make('session-unconfirmed');
const turnId = TurnId.make('turn-1');
const messageId = MessageId.make('message-1');

const served: ReadonlyArray<SessionStreamItem> = [
  {
    _tag: 'Live',
    state: {
      agentStatus: 'ready',
      status: 'idle',
      title: { autoIsPlaceholder: false },
      options: { permissionMode: 'auto' },
      commands: [],
      commandsLoaded: true,
      queue: [],
      canAttachImages: true,
      imageLimits: { maxBase64Bytes: 1024, maxDimensionPx: 100, maxPerMessage: 1 },
      cancelGrace: { phase: 'ready', otherWorkingCount: 2 },
      unconfirmedExit: { pid: 4321, state: 'killTimedOut' },
      isDraft: true,
      installKind: 'native',
      installInstructions: 'Install Antigravity from https://antigravity.google/download',
      installedVersion: '1.1.0',
      versionQualification: 'unverified',
      upgradeCommand: 'Update Antigravity to 1.2.0',
      modelsLimitation: 'Third-party models excluded.',
      capabilities: {
        models: true,
        effort: false,
        images: true,
        askMode: false,
        resume: true,
        contextUsage: true,
        supportsCompaction: false,
        supportsIsolatedSummary: false,
        modelChangePreservesContext: true,
        crossDeviceTools: true,
      },
      contextUsage: { _tag: 'reported', used: 24_000, capacity: 200_000 },
      forkLineage: {
        sourceSessionId: confirmSessionId,
        sourceTurnId: turnId,
        sourceTurnNumber: 1,
        sourceTitle: 'Source session',
      },
      forks: [{ forkSessionId: failSessionId, sourceTurnId: turnId, forkTitle: 'Fork session' }],
      activity: { kind: 'execute', target: 'npm test', startedAt: 1_700_000_000_000 },
      blockedTarget: 'git push',
    },
  },
  {
    _tag: 'Transcript',
    event: { seq: 3, at: 1, item: { _tag: 'TurnStarted', turnId, permissionMode: 'auto' } },
  },
  {
    _tag: 'Transcript',
    event: {
      seq: 4,
      at: 2,
      item: {
        _tag: 'Message',
        id: messageId,
        turnId,
        role: 'agent',
        parts: [
          { _tag: 'text', text: 'Hel' },
          {
            _tag: 'issue',
            ref: { projectId: ProjectId.make('p'), key: IssueKey.make('123') },
            binding: {
              kind: 'github-issues',
              canonicalPath: 'owner/repo',
              scope: { opaque: 'all', label: 'Entire project' },
            },
            title: 'Fix',
            type: 'Issue',
            state: 'open',
            url: 'https://github.com/owner/repo/issues/123',
            isClosed: false,
            author: 'Ada',
            assignees: ['Bob'],
            labels: ['urgent'],
            milestone: null,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-02',
            body: 'Issue body',
            comments: [{ author: 'Bob', createdAt: '2026-01-03', body: 'Comment' }],
            omittedComments: 2,
            cachedFetchedAt: '2026-01-04T00:00:00.000Z',
          },
        ],
      },
    },
  },
  {
    _tag: 'Transcript',
    event: { seq: 5, at: 3, item: { _tag: 'MessageDelta', id: messageId, text: 'lo' } },
  },
  {
    _tag: 'Transcript',
    event: {
      seq: 6,
      at: 4,
      item: {
        _tag: 'Step',
        id: StepId.make('step-1'),
        turnId,
        title: 'npm test',
        kind: 'execute',
        status: 'failed',
        files: [],
        diffs: [],
        output: '1 failing',
        startedAt: 1_700_000_000_000,
        endedAt: 1_700_000_011_000,
        cwd: '/work/demo',
        input: 'npm test',
        exitCode: 1,
        outputTruncated: true,
      },
    },
  },
  {
    _tag: 'Transcript',
    event: {
      seq: 7,
      at: 5,
      item: {
        _tag: 'StepDelta',
        id: StepId.make('step-1'),
        output: 'more output\n',
        truncated: true,
      },
    },
  },
  {
    _tag: 'Transcript',
    event: { seq: 8, at: 6, item: { _tag: 'TurnEnded', turnId, outcome: { _tag: 'done' } } },
  },
];

const listedSummaries: ReadonlyArray<SessionSummary> = [
  {
    id: sessionId,
    agentId: AgentId.make('fake'),
    title: { auto: 'Run tests', autoIsPlaceholder: false },
    lastActivityAt: 1_700_000_000_000,
    status: 'working',
    activity: { kind: 'execute', target: 'npm test', startedAt: 1_700_000_000_100 },
    blockedTarget: 'git push',
    workers: [
      {
        sessionId: confirmSessionId,
        parentSessionId: sessionId,
        title: 'Worker one',
        state: 'requiresAction',
        activity: { kind: 'thinking', target: '', startedAt: 1_700_000_000_200 },
        blockedTarget: 'rm -rf build',
      },
    ],
  },
];

const die = () => Effect.die('not served in this spec');

/** Serves `served` for any Session after the asked `afterSeq`, remembering what was asked. */
const asked: Array<number | undefined> = [];
const layerHandlers = SessionsRpcs.toLayer({
  'Session.changes': () => Stream.empty,
  'Session.list': () => Effect.succeed(listedSummaries),
  'Session.create': die,
  'Session.setAgent': die,
  'Session.prompt': die,
  'Session.steer': () => Effect.die('unused'),
  'Session.enqueue': () => Effect.die('unused'),
  'Session.setQueue': () => Effect.die('unused'),
  'Session.clearQueue': () => Effect.die('unused'),
  'Session.rename': () => Effect.void,
  'Session.openAgentLog': () => Effect.void,
  'Session.retryAgent': () => Effect.void,
  'Session.loginAgent': () => Effect.void,
  'Session.cancel': die,
  'Session.stopAgent': ({ sessionId: target, force }) => {
    if (target === failSessionId) {
      return Effect.fail(
        new SessionError({
          reason: 'ExitUnconfirmed',
          detail: 'Agent fake (PID 4321, state: killTimedOut) did not confirm exit',
        }),
      );
    }
    if (target === confirmSessionId && force !== true) {
      return Effect.succeed({
        _tag: 'confirmRequired',
        otherWorkingCount: 2,
        agentName: 'Fake',
      });
    }
    return Effect.succeed({ _tag: 'stopped', pid: 4321 });
  },
  'Session.answerPermission': die,
  'Session.setOption': die,
  'Session.clearContext': die,
  'Session.compact': die,
  'Session.startEmptyContext': die,
  'Session.archive': die,
  'Session.moveToGroup': () => Effect.die('unused'),
  'Session.unarchive': die,
      'Session.setPinned': () => Effect.void,
  'Session.countWorkers': die,
  'Session.delete': die,
  'Session.events': ({ sessionId: target, afterSeq }) => {
    if (target === failSessionId) {
      return Stream.fail(
        new SessionError({ reason: 'RemoteOffline', detail: 'Remote device offline' }),
      );
    }
    asked.push(afterSeq);
    return Stream.fromIterable(
      served.filter(
        (item) =>
          item._tag === 'Live' ||
          item._tag === 'TranscriptReset' ||
          item.event.seq > (afterSeq ?? 0),
      ),
    );
  },
  'Session.getComposer': die,
  'Session.setComposer': die,
  'Session.prepareHandoff': ({ sessionId: target, kind }) =>
    Effect.succeed({
      kind,
      endpoint: { sessionId: target, turnNumber: 1, seq: 1, messageCount: 1 },
      summary: 'Goal: round-trip handoff',
      draftSource: 'transcriptExtract' as const,
      images: [],
      destinations: [],
      defaultDestinationAgentId: AgentId.make('fake'),
    }),
  'Session.revalidateHandoff': die,
  'Session.executeHandoff': ({ kind }) =>
    Effect.succeed({
      _tag: 'committed' as const,
      contextId: 'ctx-1',
      ...(kind === 'fork' ? { forkSessionId: failSessionId } : {}),
    }),
  'Session.listHandoffAttempts': () => Effect.succeed([]),
  'Session.workersGraph': ({ sessionId: target }) => {
    if (target === failSessionId) {
      return Stream.fail(
        new SessionError({ reason: 'RemoteOffline', detail: 'Remote device offline' }),
      );
    }
    if (target === confirmSessionId) {
      return Stream.fromIterable<WorkersGraphEvent>([
        {
          _tag: 'Snapshot',
          sessionId: target,
          turns: [{ turnId, label: 'Lint worker turn', startedAt: 125 }],
          workers: [
            {
              sessionId: SessionId.make('nested-worker-1'),
              parentSessionId: target,
              parentTurnId: turnId,
              title: 'Sub-lint worker',
              agentId: AgentId.make('fake'),
              agentName: 'Fake',
              status: 'done',
              createdAt: 135,
              startedAt: 136,
              endedAt: 180,
              nestedWorkerCount: 0,
              steps: [],
            },
          ],
        },
      ]);
    }
    return Stream.fromIterable<WorkersGraphEvent>([
      {
        _tag: 'Snapshot',
        sessionId: target,
        turns: [{ turnId, label: 'Run tests', startedAt: 100, endedAt: 500 }],
        workers: [
          {
            sessionId: confirmSessionId,
            parentSessionId: target,
            parentTurnId: turnId,
            title: 'Lint worker',
            agentId: AgentId.make('fake'),
            agentName: 'Fake',
            modelName: 'Model A',
            status: 'running',
            createdAt: 120,
            startedAt: 125,
            contextUsage: { _tag: 'reported', used: 4_000, capacity: 100_000 },
            nestedWorkerCount: 1,
            steps: [
              {
                stepId: StepId.make('w-step-1'),
                turnId,
                kind: 'execute',
                label: 'npm run lint',
                status: 'running',
                startedAt: 130,
              },
            ],
          },
        ],
      },
      {
        _tag: 'StepUpsert',
        workerSessionId: confirmSessionId,
        step: {
          stepId: StepId.make('w-step-1'),
          turnId,
          kind: 'execute',
          label: 'npm run lint',
          status: 'done',
          startedAt: 130,
          endedAt: 200,
        },
      },
    ]);
  },
  'Session.getStep': ({ sessionId: target, stepId }) => {
    if (target === failSessionId) {
      return Effect.fail(
        new SessionError({ reason: 'RemoteOffline', detail: 'Remote device offline' }),
      );
    }
    return Effect.succeed<Step>({
      _tag: 'Step',
      id: stepId,
      turnId,
      title: 'npm run lint',
      kind: 'execute',
      status: 'done',
      files: ['src/index.ts'],
      diffs: [],
      output: '0 errors',
      startedAt: 130,
      endedAt: 200,
      exitCode: 0,
    });
  },
});

/** A page load: a fresh port pair and a new client against the running server. */
const startServer = Effect.fnUntraced(function* () {
  const context = yield* Layer.build(
    RpcServer.layer(SessionsRpcs).pipe(
      Layer.provideMerge(layerIpcServer),
      Layer.provide(layerHandlers),
    ),
  );
  const handoff = Context.get(context, RpcPortHandoff);
  return Effect.fnUntraced(function* () {
    const { port1, port2 } = new MessageChannel();
    handoff.bind(serverPort(port1));
    const protocol = yield* Layer.build(layerClientProtocol(clientPort(port2)));
    return yield* RpcClient.make(SessionsRpcs).pipe(Effect.provideContext(protocol));
  });
});

describe('Session.events over the MessagePort transport', () => {
  it.live('streams the live state and Transcript events intact, and again after a reload', () =>
    Effect.gen(function* () {
      const connect = yield* startServer();
      const first = yield* connect();
      const all = yield* first['Session.events']({ sessionId }).pipe(
        Stream.runCollect,
        Effect.timeout('5 seconds'),
      );
      expect([...all]).toEqual(served);

      // A reload: a new port and client, resubscribing after what the last one saw.
      const second = yield* connect();
      const rest = yield* second['Session.events']({ sessionId, afterSeq: 4 }).pipe(
        Stream.runCollect,
        Effect.timeout('5 seconds'),
      );
      expect([...rest]).toEqual([served[0], served[3], served[4], served[5], served[6]]);
      expect(asked).toEqual([undefined, 4]);
    }).pipe(Effect.scoped),
  );

  it.live('round-trips Session.stopAgent confirmRequired, stopped, and ExitUnconfirmed error', () =>
    Effect.gen(function* () {
      const connect = yield* startServer();
      const client = yield* connect();

      const confirm = yield* client['Session.stopAgent']({ sessionId: confirmSessionId });
      expect(confirm).toEqual({
        _tag: 'confirmRequired',
        otherWorkingCount: 2,
        agentName: 'Fake',
      });

      const stopped = yield* client['Session.stopAgent']({
        sessionId: confirmSessionId,
        force: true,
      });
      expect(stopped).toEqual({ _tag: 'stopped', pid: 4321 });

      const failed = yield* client['Session.stopAgent']({ sessionId: failSessionId }).pipe(
        Effect.flip,
      );
      expect(failed._tag).toBe('SessionError');
      if (failed._tag === 'SessionError') {
        expect(failed.reason).toBe('ExitUnconfirmed');
        expect(failed.detail).toContain('4321');
      }
    }).pipe(Effect.scoped),
  );

  it.live('round-trips Session.prepareHandoff and Session.listHandoffAttempts', () =>
    Effect.gen(function* () {
      const connect = yield* startServer();
      const client = yield* connect();

      const prep = yield* client['Session.prepareHandoff']({
        sessionId: confirmSessionId,
        kind: 'switch',
      });
      expect(prep.kind).toBe('switch');
      expect(prep.draftSource).toBe('transcriptExtract');

      const attempts = yield* client['Session.listHandoffAttempts']({
        sessionId: confirmSessionId,
      });
      expect(attempts).toEqual([]);

      const forkPrep = yield* client['Session.prepareHandoff']({
        sessionId: confirmSessionId,
        kind: 'fork',
      });
      expect(forkPrep.kind).toBe('fork');

      const forkResult = yield* client['Session.executeHandoff']({
        sessionId: confirmSessionId,
        kind: 'fork',
        endpoint: forkPrep.endpoint,
        targetAgentId: AgentId.make('fake'),
        summary: forkPrep.summary,
        selectedImageIds: [],
      });
      expect(forkResult).toEqual({
        _tag: 'committed',
        contextId: 'ctx-1',
        forkSessionId: failSessionId,
      });
    }).pipe(Effect.scoped),
  );

  it.live('round-trips SessionSummary and SessionWorkerSummary live activity fields', () =>
    Effect.gen(function* () {
      const connect = yield* startServer();
      const client = yield* connect();
      const listed = yield* client['Session.list']({ projectId: ProjectId.make('project-1') });
      expect(listed).toEqual(listedSummaries);
    }).pipe(Effect.scoped),
  );

  it.live('round-trips Session.workersGraph stream and Session.getStep unary RPC', () =>
    Effect.gen(function* () {
      const connect = yield* startServer();
      const client = yield* connect();
      const events = yield* client['Session.workersGraph']({ sessionId }).pipe(
        Stream.runCollect,
        Effect.timeout('5 seconds'),
      );
      expect(events).toHaveLength(2);
      expect(events[0]?._tag).toBe('Snapshot');
      expect(events[1]?._tag).toBe('StepUpsert');

      const step = yield* client['Session.getStep']({
        sessionId: confirmSessionId,
        stepId: StepId.make('w-step-1'),
      });
      expect(step.id).toBe(StepId.make('w-step-1'));
      expect(step.output).toBe('0 errors');
      expect(step.exitCode).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.live('round-trips on-demand nested Session.workersGraph subscription for a child Worker', () =>
    Effect.gen(function* () {
      const connect = yield* startServer();
      const client = yield* connect();
      const parentEvents = yield* client['Session.workersGraph']({ sessionId }).pipe(
        Stream.runCollect,
        Effect.timeout('5 seconds'),
      );
      const snapshot = parentEvents[0];
      expect(snapshot?._tag).toBe('Snapshot');
      if (snapshot?._tag !== 'Snapshot') return;
      expect(snapshot.workers[0]?.nestedWorkerCount).toBe(1);

      const childSessionId = snapshot.workers[0]?.sessionId;
      expect(childSessionId).toBe(confirmSessionId);
      if (childSessionId === undefined) return;

      const nestedEvents = yield* client['Session.workersGraph']({
        sessionId: childSessionId,
      }).pipe(Stream.runCollect, Effect.timeout('5 seconds'));
      expect(nestedEvents).toHaveLength(1);
      const nestedSnapshot = nestedEvents[0];
      expect(nestedSnapshot?._tag).toBe('Snapshot');
      if (nestedSnapshot?._tag !== 'Snapshot') return;
      expect(nestedSnapshot.workers).toHaveLength(1);
      expect(nestedSnapshot.workers[0]?.title).toBe('Sub-lint worker');
      expect(nestedSnapshot.workers[0]?.parentSessionId).toBe(confirmSessionId);
    }).pipe(Effect.scoped),
  );

  it.live(
    'propagates SessionError RemoteOffline over transport for Session.workersGraph, Session.getStep, and Session.events',
    () =>
      Effect.gen(function* () {
        const connect = yield* startServer();
        const client = yield* connect();

        const graphErr = yield* client['Session.workersGraph']({
          sessionId: failSessionId,
        }).pipe(Stream.runCollect, Effect.flip, Effect.timeout('5 seconds'));
        expect(graphErr._tag).toBe('SessionError');
        if (graphErr._tag === 'SessionError') {
          expect(graphErr.reason).toBe('RemoteOffline');
        }

        const stepErr = yield* client['Session.getStep']({
          sessionId: failSessionId,
          stepId: StepId.make('w-step-1'),
        }).pipe(Effect.flip, Effect.timeout('5 seconds'));
        expect(stepErr._tag).toBe('SessionError');
        if (stepErr._tag === 'SessionError') {
          expect(stepErr.reason).toBe('RemoteOffline');
        }

        const eventsErr = yield* client['Session.events']({
          sessionId: failSessionId,
        }).pipe(Stream.runCollect, Effect.flip, Effect.timeout('5 seconds'));
        expect(eventsErr._tag).toBe('SessionError');
        if (eventsErr._tag === 'SessionError') {
          expect(eventsErr.reason).toBe('RemoteOffline');
        }
      }).pipe(Effect.scoped),
  );
});
