import { describe, expect, it } from 'vitest';
import {
  PermissionRequestId,
  SessionId,
  StepId,
  ThoughtId,
  TurnId,
  type PermissionRequest,
  type SessionStreamItem,
  type Step,
  type WorkerInfo,
} from '../../../shared/sessions/sessions.rpc';
import { applyTurnFlowEvent, buildTurnFlowPills, emptyTurnFlowState } from './turn-flow-model';

const t1 = TurnId.make('t-1');
const s1 = StepId.make('step-1');
const s2 = StepId.make('step-2');
const s3 = StepId.make('step-3');
const s4 = StepId.make('step-4');
const th1 = ThoughtId.make('th-1');
const p1 = PermissionRequestId.make('perm-1');

const makeStep = (overrides: Partial<Step> & { id: StepId; turnId: TurnId }): Step => ({
  _tag: 'Step',
  title: 'Read file',
  kind: 'read',
  status: 'done',
  files: [],
  diffs: [],
  output: '',
  ...overrides,
});

const transcript = (
  seq: number,
  at: number,
  item: Extract<SessionStreamItem, { _tag: 'Transcript' }>['event']['item'],
): SessionStreamItem => ({
  _tag: 'Transcript',
  event: { seq, at, item },
});

describe('turn-flow-model', () => {
  it('folds Steps, StepDelta, Thoughts, ThoughtDelta, PermissionRequests, and Workers', () => {
    let state = emptyTurnFlowState;
    state = applyTurnFlowEvent(
      state,
      transcript(1, 1_000, { _tag: 'Thought', id: th1, turnId: t1, text: 'Plan' }),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(2, 1_200, { _tag: 'ThoughtDelta', id: th1, text: ' the fix' }),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(
        3,
        2_000,
        makeStep({
          id: s1,
          turnId: t1,
          kind: 'execute',
          title: 'npm test',
          status: 'running',
          startedAt: 2_000,
        }),
      ),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(4, 2_500, { _tag: 'StepDelta', id: s1, output: 'ok\n' }),
    );
    const worker: WorkerInfo = {
      sessionId: SessionId.make('w-1'),
      title: 'Subagent worker',
      state: 'running',
      startedAt: 3_000,
      turnId: t1,
    };
    state = applyTurnFlowEvent(state, {
      _tag: 'Live',
      state: {
        agentStatus: 'ready',
        status: 'working',
        workers: [worker],
        options: { permissionMode: 'ask' },
        commands: [],
        queue: [],
        title: { autoIsPlaceholder: true },
        commandsLoaded: true,
        canAttachImages: false,
        imageLimits: { maxBase64Bytes: 0, maxDimensionPx: 0, maxPerMessage: 0 },
      },
    });

    const built = buildTurnFlowPills(state, t1, { nowMs: 4_000, expandedGroupIds: new Set() });
    expect(built.pills.map((p) => p.kind)).toEqual(['thought', 'step', 'worker']);
    expect(built.pills[0]?.pill.label).toContain('Plan the fix');
    expect(built.stepsById.get(s1)?.output).toBe('ok\n');
    expect(built.pills[2]?.pill.badge).toBe('Worker');
  });

  it('collapses 2+ consecutive read/search/fetch Steps into a group pill and expands when toggled', () => {
    let state = emptyTurnFlowState;
    state = applyTurnFlowEvent(
      state,
      transcript(
        1,
        1_000,
        makeStep({
          id: s1,
          turnId: t1,
          kind: 'read',
          title: 'a.ts',
          startedAt: 1_000,
          endedAt: 1_500,
        }),
      ),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(
        2,
        1_600,
        makeStep({
          id: s2,
          turnId: t1,
          kind: 'search',
          title: 'rg foo',
          startedAt: 1_600,
          endedAt: 2_000,
        }),
      ),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(
        3,
        2_100,
        makeStep({
          id: s3,
          turnId: t1,
          kind: 'fetch',
          title: 'https://example.com',
          startedAt: 2_100,
          endedAt: 2_600,
        }),
      ),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(
        4,
        3_000,
        makeStep({
          id: s4,
          turnId: t1,
          kind: 'edit',
          title: 'Edit a.ts',
          startedAt: 3_000,
          endedAt: 3_500,
        }),
      ),
    );

    const collapsed = buildTurnFlowPills(state, t1, { nowMs: 4_000, expandedGroupIds: new Set() });
    expect(collapsed.pills.map((p) => p.kind)).toEqual(['group', 'step']);
    const groupId = collapsed.pills[0]?.pill.id ?? '';
    expect(collapsed.pills[0]?.pill.badge).toBe('3');

    const expanded = buildTurnFlowPills(state, t1, {
      nowMs: 4_000,
      expandedGroupIds: new Set([groupId]),
    });
    expect(expanded.pills.map((p) => p.kind)).toEqual(['step', 'step', 'step', 'step']);
  });

  it('auto-expands a group when a member is active, failed, or waiting on Permission', () => {
    const buildWithSecondStep = (
      secondOverrides: Partial<Step>,
      permission?: PermissionRequest,
    ) => {
      let state = emptyTurnFlowState;
      state = applyTurnFlowEvent(
        state,
        transcript(
          1,
          1_000,
          makeStep({ id: s1, turnId: t1, kind: 'read', startedAt: 1_000, endedAt: 1_500 }),
        ),
      );
      state = applyTurnFlowEvent(
        state,
        transcript(
          2,
          1_600,
          makeStep({
            id: s2,
            turnId: t1,
            kind: 'read',
            startedAt: 1_600,
            endedAt: 2_000,
            ...secondOverrides,
          }),
        ),
      );
      if (permission !== undefined) {
        state = applyTurnFlowEvent(state, transcript(3, 1_700, permission));
      }
      return buildTurnFlowPills(state, t1, { nowMs: 3_000, expandedGroupIds: new Set() });
    };

    expect(buildWithSecondStep({ status: 'running', endedAt: undefined }).pills).toHaveLength(2);
    expect(buildWithSecondStep({ status: 'failed' }).pills).toHaveLength(2);
    expect(
      buildWithSecondStep(
        { status: 'done' },
        {
          _tag: 'PermissionRequest',
          id: p1,
          turnId: t1,
          stepId: s2,
          options: [],
          state: { _tag: 'pending' },
        },
      ).pills,
    ).toHaveLength(2);
  });

  it('stacks timestamp-overlapping Steps into parallel lanes and attaches pending Permission gates', () => {
    let state = emptyTurnFlowState;
    state = applyTurnFlowEvent(
      state,
      transcript(
        1,
        1_000,
        makeStep({
          id: s1,
          turnId: t1,
          kind: 'execute',
          title: 'build',
          startedAt: 1_000,
          endedAt: 5_000,
        }),
      ),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(
        2,
        2_000,
        makeStep({
          id: s2,
          turnId: t1,
          kind: 'edit',
          title: 'write file',
          status: 'running',
          startedAt: 2_000,
        }),
      ),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(3, 2_100, {
        _tag: 'PermissionRequest',
        id: p1,
        turnId: t1,
        stepId: s2,
        options: [],
        state: { _tag: 'pending' },
      }),
    );
    state = applyTurnFlowEvent(
      state,
      transcript(
        4,
        5_500,
        makeStep({
          id: s3,
          turnId: t1,
          kind: 'execute',
          title: 'lint',
          startedAt: 5_500,
          endedAt: 6_500,
        }),
      ),
    );

    const built = buildTurnFlowPills(state, t1, { nowMs: 7_000, expandedGroupIds: new Set() });
    const laneById = new Map(built.pills.map((p) => [p.pill.id, p.pill.lane]));
    expect(laneById.get(s1)).toBe(0);
    expect(laneById.get(s2)).toBe(1);
    expect(laneById.get(s3)).toBe(0);

    const blocked = built.pills.find((p) => p.pill.id === s2)?.pill;
    expect(blocked?.status).toBe('warning');
    expect(blocked?.gateId).toBe(p1);
    expect(blocked?.gateLabel).toBe('Permission');
  });
});
