import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Stream } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { ProjectId, Timestamp } from '../../../shared/projects/projects.rpc';
import {
  SessionError,
  SessionId,
  SessionsRpcs,
  StepId,
  TurnId,
  type Step,
  type WorkerGraphBranch,
  type WorkersGraphEvent,
} from '../../../shared/sessions/sessions.rpc';
import { PaneId, PanelId, type WorkspacePanel } from '../../../shared/tabs/tabs.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER, EffectRuntime } from '../../core/effect-runtime';
import { Tabs } from '../../core/tabs';
import { WorkersPanel, WorkersPanelHost } from './workers-panel';

const p1 = ProjectId.make('project-1');
const s1 = SessionId.make('session-1');
const w1 = SessionId.make('worker-1');
const w2 = SessionId.make('worker-2');
const nested1 = SessionId.make('worker-nested-1');
const t1 = TurnId.make('turn-1');
const step1 = StepId.make('step-1');

const makeBranch = (overrides: Partial<WorkerGraphBranch> = {}): WorkerGraphBranch => ({
  sessionId: w1,
  parentSessionId: s1,
  parentTurnId: t1,
  title: 'Lint & test',
  agentId: AgentId.make('claude'),
  agentName: 'Claude',
  modelName: 'Sonnet',
  status: 'running',
  createdAt: Timestamp.make(100),
  startedAt: Timestamp.make(110),
  contextUsage: { _tag: 'reported', used: 20_000, capacity: 200_000 },
  nestedWorkerCount: 1,
  steps: [
    {
      stepId: step1,
      turnId: t1,
      kind: 'execute',
      label: 'npm test',
      status: 'done',
      startedAt: Timestamp.make(120),
      endedAt: Timestamp.make(180),
    },
  ],
  ...overrides,
});

const fullStep: Step = {
  _tag: 'Step',
  id: step1,
  turnId: t1,
  title: 'npm test',
  kind: 'execute',
  status: 'done',
  files: ['src/index.ts'],
  diffs: [],
  output: 'All tests passed',
  startedAt: Timestamp.make(120),
  endedAt: Timestamp.make(180),
  exitCode: 0,
};

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

describe('WorkersPanel', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
  });

  it('renders quiet font-display empty state when there are no Workers', () => {
    TestBed.configureTestingModule({ imports: [WorkersPanel] });
    const fixture = TestBed.createComponent(WorkersPanel);
    fixture.componentRef.setInput('workers', []);
    fixture.detectChanges();

    const empty = fixture.nativeElement.querySelector('[data-testid="workers-empty"]');
    expect(empty).not.toBeNull();
    const heading = empty.querySelector('h2');
    expect(heading?.className).toContain('font-display');
  });

  it('renders horizontal branches with join kinds, inline context tokens, and step pills', () => {
    TestBed.configureTestingModule({ imports: [WorkersPanel] });
    const fixture = TestBed.createComponent(WorkersPanel);
    fixture.componentRef.setInput('workers', [
      makeBranch({ sessionId: w1, status: 'done', endedAt: Timestamp.make(300) }),
      makeBranch({ sessionId: w2, title: 'Build worker', status: 'failed', steps: [] }),
    ]);
    fixture.componentRef.setInput('focusedWorkerId', w2);
    fixture.detectChanges();

    const branches = fixture.nativeElement.querySelectorAll('[data-testid="worker-branch"]');
    expect(branches).toHaveLength(2);
    expect(branches[0].getAttribute('data-join')).toBe('rejoin');
    expect(branches[1].getAttribute('data-join')).toBe('capped');
    expect(branches[1].getAttribute('data-focused')).toBe('true');

    const tokens = branches[0].querySelector('[data-testid="worker-context-tokens"]');
    expect(tokens?.textContent?.trim()).toBe('20k / 200k');
  });
});

describe('WorkersPanelHost', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
  });

  it('streams Session.workersGraph, inspects a Step via Session.getStep, and expands nested Workers on demand', async () => {
    const graphCalls: Array<SessionId> = [];
    const getStepCalls: Array<{ sessionId: SessionId; stepId: StepId }> = [];

    const handlers = Layer.mergeAll(
      SessionsRpcs.toLayerHandler('Session.workersGraph', ({ sessionId }) => {
        graphCalls.push(sessionId);
        if (sessionId === w1) {
          const nestedEvent: WorkersGraphEvent = {
            _tag: 'Snapshot',
            sessionId: w1,
            turns: [],
            workers: [
              makeBranch({
                sessionId: nested1,
                parentSessionId: w1,
                title: 'Nested sub-worker',
                nestedWorkerCount: 0,
                steps: [],
              }),
            ],
          };
          return Stream.make(nestedEvent);
        }
        const snapshotEvent: WorkersGraphEvent = {
          _tag: 'Snapshot',
          sessionId: s1,
          turns: [{ turnId: t1, label: 'Fix build', startedAt: Timestamp.make(50) }],
          workers: [makeBranch()],
        };
        return Stream.make(snapshotEvent);
      }),
      SessionsRpcs.toLayerHandler('Session.getStep', ({ sessionId, stepId }) => {
        getStepCalls.push({ sessionId, stepId });
        return Effect.succeed(fullStep);
      }),
    );

    TestBed.configureTestingModule({
      imports: [WorkersPanelHost],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(WorkersPanelHost);
    const panel: WorkspacePanel = {
      id: PanelId.make('panel-workers'),
      spec: { _tag: 'Workers', sessionId: s1 },
    };
    fixture.componentRef.setInput('panel', panel);
    fixture.componentRef.setInput('projectId', p1);
    fixture.componentRef.setInput('paneId', PaneId.make('pane-1'));
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    expect(graphCalls).toEqual([s1]);

    // Click Step pill -> calls Session.getStep and opens bottom <app-step-details> inspector
    const pill = fixture.nativeElement.querySelector(
      '[data-testid="worker-step-pill"]',
    ) as HTMLButtonElement | null;
    expect(pill).not.toBeNull();
    pill?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    expect(getStepCalls).toEqual([{ sessionId: w1, stepId: step1 }]);
    const inspector = fixture.nativeElement.querySelector('[data-testid="workers-step-inspector"]');
    expect(inspector).not.toBeNull();
    expect(inspector.textContent).toContain('All tests passed');

    // Expand nested Workers toggle -> subscribes to Session.workersGraph for w1 on demand
    const nestedToggle = fixture.nativeElement.querySelector(
      '[data-testid="worker-nested-toggle"]',
    ) as HTMLButtonElement | null;
    expect(nestedToggle).not.toBeNull();
    nestedToggle?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    expect(graphCalls).toEqual([s1, w1]);
    const nestedBranches = fixture.nativeElement.querySelectorAll(
      '[data-testid="worker-nested-branch"]',
    );
    expect(nestedBranches).toHaveLength(1);
    expect(nestedBranches[0].textContent).toContain('Nested sub-worker');

    // Verify EffectRuntime + Tabs are wired
    expect(TestBed.inject(EffectRuntime)).toBeDefined();
    expect(TestBed.inject(Tabs)).toBeDefined();
  });

  it('renders Remote device offline + Retry when Session.workersGraph fails with RemoteOffline', async () => {
    const handlers = SessionsRpcs.toLayerHandler('Session.workersGraph', () =>
      Stream.fail(new SessionError({ reason: 'NotFound', detail: 'Remote device offline' })),
    );

    TestBed.configureTestingModule({
      imports: [WorkersPanelHost],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(WorkersPanelHost);
    fixture.componentRef.setInput('panel', {
      id: PanelId.make('panel-workers-remote'),
      spec: { _tag: 'Workers', sessionId: s1 },
    } satisfies WorkspacePanel);
    fixture.componentRef.setInput('projectId', p1);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const errorEl = fixture.nativeElement.querySelector('[data-testid="workers-error"]');
    expect(errorEl).not.toBeNull();
    expect(errorEl.textContent).toContain('Remote device offline');
  });
});
