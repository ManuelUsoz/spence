import { describe, expect, it } from 'vitest';
import { Timestamp } from '../../../shared/projects/projects.rpc';
import {
  SessionId,
  StepId,
  TurnId,
  type WorkerGraphBranch,
} from '../../../shared/sessions/sessions.rpc';
import {
  applyWorkersGraphEvent,
  branchJoinKind,
  emptyWorkersGraphState,
  formatWorkerContext,
  sortWorkersActiveFirst,
  workerStepToPillStatus,
} from './workers-graph-model';

const parentId = SessionId.make('parent-1');
const worker1 = SessionId.make('worker-1');
const turn1 = TurnId.make('turn-1');
const step1 = StepId.make('step-1');

const makeBranch = (overrides: Partial<WorkerGraphBranch> = {}): WorkerGraphBranch => ({
  sessionId: worker1,
  parentSessionId: parentId,
  parentTurnId: turn1,
  title: 'Test runner',
  status: 'running',
  createdAt: Timestamp.make(100),
  nestedWorkerCount: 0,
  steps: [],
  ...overrides,
});

describe('workers-graph-model', () => {
  it('folds Snapshot, WorkerUpsert, StepUpsert, and WorkerRemoved', () => {
    let state = applyWorkersGraphEvent(emptyWorkersGraphState, {
      _tag: 'Snapshot',
      sessionId: parentId,
      turns: [{ turnId: turn1, label: 'Turn 1', startedAt: Timestamp.make(50) }],
      workers: [makeBranch()],
    });
    expect(state.hasSnapshot).toBe(true);
    expect(state.workers).toHaveLength(1);

    state = applyWorkersGraphEvent(state, {
      _tag: 'StepUpsert',
      workerSessionId: worker1,
      step: {
        stepId: step1,
        turnId: turn1,
        kind: 'execute',
        label: 'npm test',
        status: 'running',
        startedAt: Timestamp.make(110),
      },
    });
    expect(state.workers[0]?.steps).toHaveLength(1);

    state = applyWorkersGraphEvent(state, {
      _tag: 'WorkerUpsert',
      worker: makeBranch({ status: 'done', endedAt: Timestamp.make(200) }),
    });
    expect(state.workers[0]?.status).toBe('done');

    state = applyWorkersGraphEvent(state, {
      _tag: 'WorkerRemoved',
      workerSessionId: worker1,
    });
    expect(state.workers).toHaveLength(0);
  });

  it('maps branch join kinds and context formatting', () => {
    expect(branchJoinKind('done')).toBe('rejoin');
    expect(branchJoinKind('failed')).toBe('capped');
    expect(branchJoinKind('cancelled')).toBe('capped');
    expect(branchJoinKind('running')).toBe('open');
    expect(branchJoinKind('requiresAction')).toBe('open');

    expect(formatWorkerContext({ _tag: 'reported', used: 24_000, capacity: 200_000 })).toEqual({
      label: '24k / 200k',
      ratio: 0.12,
    });
    expect(formatWorkerContext(undefined)).toEqual({ label: '', ratio: null });
    expect(
      workerStepToPillStatus({
        stepId: step1,
        turnId: turn1,
        kind: 'execute',
        label: 'git push',
        status: 'running',
        hasPendingPermission: true,
      }),
    ).toBe('warning');
  });

  it('sorts active workers (requiresAction, running) before idle/finished workers stably', () => {
    const mk = (id: string, status: 'done' | 'running' | 'failed' | 'requiresAction') => ({
      sessionId: SessionId.make(id),
      parentSessionId: SessionId.make('parent'),
      title: id,
      status,
      createdAt: 1000,
      startedAt: 1000,
      steps: [],
      nestedWorkerCount: 0,
    });
    const done1 = mk('w-done-1', 'done');
    const running1 = mk('w-run-1', 'running');
    const failed1 = mk('w-fail-1', 'failed');
    const action1 = mk('w-act-1', 'requiresAction');
    const running2 = mk('w-run-2', 'running');

    const sorted = sortWorkersActiveFirst([done1, running1, failed1, action1, running2]);
    expect(sorted.map((w) => w.sessionId)).toEqual([
      action1.sessionId,
      running1.sessionId,
      running2.sessionId,
      done1.sessionId,
      failed1.sessionId,
    ]);
  });
});
