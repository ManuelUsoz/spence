import { describe, expect, it } from 'vitest';
import {
  MessageId,
  PermissionRequestId,
  SessionId,
  StepId,
  ThoughtId,
  TurnId,
  type SessionStreamItem,
  type TranscriptEvent,
} from '../../../shared/sessions/sessions.rpc';
import {
  applyFlamegraphEvent,
  buildSessionFlamegraph,
  emptyFlamegraphState,
  type FlamegraphTranscriptState,
} from './flamegraph-model';

const tx = (seq: number, at: number, item: TranscriptEvent['item']): SessionStreamItem => ({
  _tag: 'Transcript',
  event: { seq, at, item },
});

const fold = (items: ReadonlyArray<SessionStreamItem>): FlamegraphTranscriptState =>
  items.reduce(applyFlamegraphEvent, emptyFlamegraphState);

describe('flamegraph-model', () => {
  it('returns null when no turns exist', () => {
    expect(buildSessionFlamegraph(emptyFlamegraphState, new Map(), 10_000)).toBeNull();
  });

  it('builds Session -> Turn -> Model / Tool / Waiting on you spans with token attribution', () => {
    const turnId = TurnId.make('t1');
    const stepId = StepId.make('s1');
    const permId = PermissionRequestId.make('p1');

    const state = fold([
      tx(1, 0, { _tag: 'TurnStarted', turnId, permissionMode: 'ask' }),
      tx(2, 0, {
        _tag: 'Message',
        id: MessageId.make('m1'),
        turnId,
        role: 'user',
        parts: [{ _tag: 'text', text: 'Run tests and fix' }],
      }),
      tx(3, 100, { _tag: 'Thought', id: ThoughtId.make('th1'), turnId, text: 'Planning…' }),
      tx(4, 10_000, {
        _tag: 'Step',
        id: stepId,
        turnId,
        title: 'npm test',
        kind: 'execute',
        status: 'running',
        files: [],
        diffs: [],
        output: '',
        startedAt: 10_000,
      }),
      tx(5, 30_000, {
        _tag: 'Step',
        id: stepId,
        turnId,
        title: 'npm test',
        kind: 'execute',
        status: 'done',
        files: [],
        diffs: [],
        output: 'ok',
        startedAt: 10_000,
        endedAt: 30_000,
      }),
      tx(6, 30_000, {
        _tag: 'PermissionRequest',
        id: permId,
        turnId,
        stepId,
        options: [],
        state: { _tag: 'pending' },
      }),
      tx(7, 50_000, {
        _tag: 'PermissionRequest',
        id: permId,
        turnId,
        stepId,
        options: [],
        state: { _tag: 'answered', optionId: 'allow', by: 'user' },
      }),
      tx(8, 60_000, {
        _tag: 'TurnEnded',
        turnId,
        outcome: { _tag: 'done' },
        usage: { inputTokens: 6_000, outputTokens: 4_000, totalTokens: 10_000 },
      }),
    ]);

    const root = buildSessionFlamegraph(state, new Map(), 60_000);
    expect(root).not.toBeNull();
    expect(root?.endMs).toBe(60_000);
    expect(root?.tokens).toBe(10_000);
    expect(root?.children).toHaveLength(1);

    const turn = root?.children[0];
    expect(turn?.label).toBe('Turn 1 · Run tests and fix');
    const categories = turn?.children.map((c) => c.category);
    expect(categories).toEqual(['model', 'tool', 'waiting', 'model']);
    expect(turn?.children[0]?.label).toBe('Plan');
    expect(turn?.children[1]?.label).toBe('Bash · npm test');
    expect(turn?.children[2]?.label).toContain('Permission:');
    expect(turn?.children[2]?.endMs).toBe(50_000);
    // Model tokens distributed proportionally across the two 10s model spans (5k each)
    expect(turn?.children[0]?.tokens).toBe(5_000);
    expect(turn?.children[3]?.tokens).toBe(5_000);
  });

  it('nests worker subagent children and rolls up worker tokens', () => {
    const turnId = TurnId.make('t1');
    const workerId = SessionId.make('w1');
    const workerTurnId = TurnId.make('wt1');

    const mainState: FlamegraphTranscriptState = {
      ...fold([
        tx(1, 0, { _tag: 'TurnStarted', turnId, permissionMode: 'auto' }),
        tx(2, 40_000, {
          _tag: 'TurnEnded',
          turnId,
          outcome: { _tag: 'done' },
          usage: { totalTokens: 2_000 },
        }),
      ]),
      workers: [
        {
          sessionId: workerId,
          title: 'Explore',
          state: 'idle',
          turnId,
          startedAt: 5_000,
        },
      ],
    };

    const workerState = fold([
      tx(1, 5_000, { _tag: 'TurnStarted', turnId: workerTurnId, permissionMode: 'auto' }),
      tx(2, 10_000, {
        _tag: 'Step',
        id: StepId.make('ws1'),
        turnId: workerTurnId,
        title: 'grep',
        kind: 'search',
        status: 'done',
        files: [],
        diffs: [],
        output: '',
        startedAt: 10_000,
        endedAt: 20_000,
      }),
      tx(3, 35_000, {
        _tag: 'TurnEnded',
        turnId: workerTurnId,
        outcome: { _tag: 'done' },
        usage: { totalTokens: 3_000 },
      }),
    ]);

    const root = buildSessionFlamegraph(mainState, new Map([[workerId, workerState]]), 40_000);
    expect(root?.tokens).toBe(5_000);
    const subagent = root?.children[0]?.children.find((c) => c.category === 'subagent');
    expect(subagent?.label).toBe('Explore');
    expect(subagent?.tokens).toBe(3_000);
    expect(subagent?.children.some((c) => c.category === 'tool')).toBe(true);
    expect(subagent?.children.some((c) => c.category === 'model')).toBe(true);
  });
});
