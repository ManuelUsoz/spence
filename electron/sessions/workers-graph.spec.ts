import { describe, expect, it } from '@effect/vitest';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import { Timestamp } from '../../src/shared/projects/projects.rpc';
import {
  PermissionRequestId,
  SessionId,
  StepId,
  TurnId,
  type TranscriptEvent,
} from '../../src/shared/sessions/sessions.rpc';
import {
  buildWorkerGraphBranch,
  buildWorkerGraphTurnAnchors,
  extractFullStep,
  toSlimWorkerStep,
} from './workers-graph';

const parentId = SessionId.make('parent-1');
const worker1Id = SessionId.make('worker-1');
const worker2Id = SessionId.make('worker-2');
const turn1 = TurnId.make('turn-1');
const turn2 = TurnId.make('turn-2');
const wTurn1 = TurnId.make('w-turn-1');
const step1 = StepId.make('step-1');

describe('workers-graph derivation', () => {
  it('extractFullStep merges StepDelta chunks onto the owning Step', () => {
    const events: ReadonlyArray<TranscriptEvent> = [
      {
        seq: 1,
        at: Timestamp.make(100),
        item: {
          _tag: 'Step',
          id: step1,
          turnId: wTurn1,
          title: 'npm test',
          kind: 'execute',
          status: 'running',
          files: ['a.ts'],
          diffs: [],
          output: 'line 1\n',
          startedAt: Timestamp.make(100),
        },
      },
      {
        seq: 2,
        at: Timestamp.make(120),
        item: {
          _tag: 'StepDelta',
          id: step1,
          output: 'line 2\n',
          truncated: true,
        },
      },
    ];

    const full = extractFullStep(events, step1);
    expect(full).toBeDefined();
    expect(full?.output).toBe('line 1\nline 2\n');
    expect(full?.outputTruncated).toBe(true);
    expect(extractFullStep(events, StepId.make('missing'))).toBeUndefined();
  });

  it('toSlimWorkerStep strips heavy output and diffs while keeping summary fields', () => {
    const slim = toSlimWorkerStep(
      {
        _tag: 'Step',
        id: step1,
        turnId: wTurn1,
        title: 'npm run lint',
        kind: 'execute',
        status: 'running',
        files: ['src/a.ts'],
        diffs: [{ path: 'src/a.ts', before: 'old', after: 'new' }],
        output: 'very large stdout payload',
        startedAt: Timestamp.make(200),
      },
      true,
    );

    expect(slim).toEqual({
      stepId: step1,
      turnId: wTurn1,
      kind: 'execute',
      label: 'npm run lint',
      status: 'running',
      startedAt: Timestamp.make(200),
      hasPendingPermission: true,
    });
    expect('output' in slim).toBe(false);
    expect('diffs' in slim).toBe(false);
  });

  it('buildWorkerGraphBranch resolves explicit parentTurnId and legacy createdAt fallback', () => {
    const parentEvents: ReadonlyArray<TranscriptEvent> = [
      {
        seq: 1,
        at: Timestamp.make(100),
        item: { _tag: 'TurnStarted', turnId: turn1, permissionMode: 'ask' },
      },
      {
        seq: 2,
        at: Timestamp.make(200),
        item: { _tag: 'TurnEnded', turnId: turn1, outcome: { _tag: 'done' } },
      },
      {
        seq: 3,
        at: Timestamp.make(300),
        item: { _tag: 'TurnStarted', turnId: turn2, permissionMode: 'ask' },
      },
    ];
    const anchors = buildWorkerGraphTurnAnchors(parentEvents);
    expect(anchors).toHaveLength(2);
    expect(anchors[0]?.turnId).toBe(turn1);
    expect(anchors[1]?.turnId).toBe(turn2);

    const workerEvents: ReadonlyArray<TranscriptEvent> = [
      {
        seq: 1,
        at: Timestamp.make(140),
        item: { _tag: 'TurnStarted', turnId: wTurn1, permissionMode: 'ask' },
      },
      {
        seq: 2,
        at: Timestamp.make(150),
        item: {
          _tag: 'Step',
          id: step1,
          turnId: wTurn1,
          title: 'read file',
          kind: 'read',
          status: 'done',
          files: ['a.ts'],
          diffs: [],
          output: 'secret big output',
          startedAt: Timestamp.make(150),
          endedAt: Timestamp.make(160),
        },
      },
      {
        seq: 3,
        at: Timestamp.make(170),
        item: {
          _tag: 'PermissionRequest',
          id: PermissionRequestId.make('perm-1'),
          turnId: wTurn1,
          stepId: step1,
          options: [],
          state: { _tag: 'pending' },
        },
      },
    ];

    // Legacy worker without parentTurnId falls back to turn1 based on createdAt=130
    const legacy = buildWorkerGraphBranch({
      sessionId: worker1Id,
      parentSessionId: parentId,
      title: 'Legacy worker',
      agentId: AgentId.make('claude'),
      agentName: 'Claude',
      createdAt: Timestamp.make(130),
      liveStatus: 'blocked',
      nestedWorkerCount: 2,
      events: workerEvents,
      parentTurns: anchors,
    });
    expect(legacy.parentTurnId).toBe(turn1);
    expect(legacy.status).toBe('requiresAction');
    expect(legacy.nestedWorkerCount).toBe(2);
    expect(legacy.steps).toHaveLength(1);
    expect(legacy.steps[0]?.hasPendingPermission).toBe(true);

    // Explicit parentTurnId takes precedence
    const explicit = buildWorkerGraphBranch({
      sessionId: worker2Id,
      parentSessionId: parentId,
      parentTurnId: turn2,
      title: 'Explicit worker',
      createdAt: Timestamp.make(130),
      liveStatus: 'idle',
      nestedWorkerCount: 0,
      events: [
        {
          seq: 1,
          at: Timestamp.make(310),
          item: { _tag: 'TurnStarted', turnId: wTurn1, permissionMode: 'ask' },
        },
        {
          seq: 2,
          at: Timestamp.make(350),
          item: {
            _tag: 'TurnEnded',
            turnId: wTurn1,
            outcome: { _tag: 'failed', reason: 'agentError', detail: 'boom' },
          },
        },
      ],
      parentTurns: anchors,
    });
    expect(explicit.parentTurnId).toBe(turn2);
    expect(explicit.status).toBe('failed');
    expect(explicit.endedAt).toBe(Timestamp.make(350));
  });
});
