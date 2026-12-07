import { describe, expect, it } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { Timestamp } from '../../../shared/projects/projects.rpc';
import {
  CompactionId,
  MessageId,
  TurnId,
  type SessionStreamItem,
} from '../../../shared/sessions/sessions.rpc';
import { applySessionFlowEvent, emptySessionFlow } from './session-flow-model';

const t1 = TurnId.make('t-1');
const t2 = TurnId.make('t-2');
const t3 = TurnId.make('t-3');
const ts = (n: number) => Timestamp.make(n);

describe('applySessionFlowEvent', () => {
  it('folds chronological Turn pills and marks Agent/Model changes', () => {
    const events: ReadonlyArray<SessionStreamItem> = [
      {
        _tag: 'Transcript',
        event: {
          seq: 1,
          at: ts(1_000),
          item: {
            _tag: 'TurnStarted',
            turnId: t1,
            agentId: AgentId.make('claude'),
            model: 'sonnet-4',
            permissionMode: 'ask',
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 2,
          at: ts(1_010),
          item: {
            _tag: 'Message',
            id: MessageId.make('m-1'),
            turnId: t1,
            role: 'user',
            parts: [{ _tag: 'text', text: 'Refactor the layout engine' }],
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 3,
          at: ts(6_000),
          item: {
            _tag: 'TurnEnded',
            turnId: t1,
            outcome: { _tag: 'done' },
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 4,
          at: ts(8_000),
          item: {
            _tag: 'TurnStarted',
            turnId: t2,
            agentId: AgentId.make('claude'),
            model: 'opus-4',
            permissionMode: 'ask',
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 5,
          at: ts(12_000),
          item: {
            _tag: 'TurnEnded',
            turnId: t2,
            outcome: { _tag: 'failed', reason: 'agentError', detail: 'boom' },
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 6,
          at: ts(15_000),
          item: {
            _tag: 'TurnStarted',
            turnId: t3,
            agentId: AgentId.make('claude'),
            model: 'opus-4',
            permissionMode: 'ask',
          },
        },
      },
    ];

    const state = events.reduce(applySessionFlowEvent, emptySessionFlow);

    expect(state.turns).toHaveLength(3);
    expect(state.turns[0]).toMatchObject({
      turnId: t1,
      label: 'Refactor the layout engine',
      status: 'done',
      startedAt: 1_000,
      endedAt: 6_000,
    });
    expect(state.turns[0]?.agentModelBadge).toBeUndefined();
    expect(state.turns[1]).toMatchObject({
      turnId: t2,
      label: 'Turn 2',
      status: 'failed',
      agentModelBadge: 'opus-4',
    });
    expect(state.turns[2]).toMatchObject({
      turnId: t3,
      label: 'Turn 3',
      status: 'running',
      endedAt: null,
    });
    expect(state.turns[2]?.agentModelBadge).toBeUndefined();
  });

  it('extracts Compaction, Summary handoff, and Context Clear milestone dividers and Context usage', () => {
    const events: ReadonlyArray<SessionStreamItem> = [
      {
        _tag: 'Transcript',
        event: {
          seq: 1,
          at: ts(2_000),
          item: {
            _tag: 'Compaction',
            id: CompactionId.make('c-1'),
            status: 'done',
            summary: 'Compacted earlier turns',
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 2,
          at: ts(4_000),
          item: {
            _tag: 'HandoffBoundary',
            kind: 'switch',
            fromAgentId: AgentId.make('claude'),
            toAgentId: AgentId.make('codex'),
            fromModel: 'sonnet-4',
            toModel: 'o3',
            summary: 'Switched agent',
            imageCount: 0,
            contextId: 'ctx-1',
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 3,
          at: ts(6_000),
          item: {
            _tag: 'ContextCleared',
            reason: 'cleared',
          },
        },
      },
      {
        _tag: 'Live',
        state: {
          agentStatus: 'ready',
          status: 'idle',
          options: { permissionMode: 'ask' },
          commands: [],
          queue: [],
          title: { autoIsPlaceholder: true },
          commandsLoaded: true,
          canAttachImages: false,
          imageLimits: { maxBase64Bytes: 0, maxDimensionPx: 0, maxPerMessage: 0 },
          contextUsage: { _tag: 'reported', used: 40_000, capacity: 200_000 },
        },
      },
    ];

    const state = events.reduce(applySessionFlowEvent, emptySessionFlow);

    expect(state.dividers.map((d) => d.kind)).toEqual(['compaction', 'handoff', 'cleared']);
    expect(state.contextUsage).toEqual({ _tag: 'reported', used: 40_000, capacity: 200_000 });
  });
});
