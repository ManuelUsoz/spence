import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Stream } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('renders Remote device offline + Retry when Session.workersGraph fails with RemoteOffline and recovers on Retry', async () => {
    let attempts = 0;
    const handlers = SessionsRpcs.toLayerHandler('Session.workersGraph', () => {
      attempts += 1;
      if (attempts === 1) {
        return Stream.fail(
          new SessionError({ reason: 'RemoteOffline', detail: 'Device disconnected' }),
        );
      }
      const snapshotEvent: WorkersGraphEvent = {
        _tag: 'Snapshot',
        sessionId: s1,
        turns: [{ turnId: t1, label: 'Fix build', startedAt: Timestamp.make(50) }],
        workers: [makeBranch()],
      };
      return Stream.make(snapshotEvent);
    });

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

    const retryBtn = fixture.nativeElement.querySelector(
      '[data-testid="workers-retry"]',
    ) as HTMLButtonElement | null;
    expect(retryBtn).not.toBeNull();
    retryBtn?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    expect(attempts).toBe(2);
    expect(fixture.nativeElement.querySelector('[data-testid="workers-error"]')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('[data-testid="worker-branch"]')).toHaveLength(1);
  });

  it('renders failed Worker branch with destructive status and keeps failed Step inspectable in the drawer', async () => {
    const failedStepId = StepId.make('step-fail-1');
    const failedStep: Step = {
      _tag: 'Step',
      id: failedStepId,
      turnId: t1,
      title: 'npm run build',
      kind: 'execute',
      status: 'failed',
      files: ['src/app.ts'],
      diffs: [],
      output: 'TS2322: Type mismatch',
      startedAt: Timestamp.make(110),
      endedAt: Timestamp.make(140),
      exitCode: 1,
    };
    const handlers = Layer.mergeAll(
      SessionsRpcs.toLayerHandler('Session.workersGraph', () => {
        const snapshotEvent: WorkersGraphEvent = {
          _tag: 'Snapshot',
          sessionId: s1,
          turns: [{ turnId: t1, label: 'Build', startedAt: Timestamp.make(50) }],
          workers: [
            makeBranch({
              status: 'failed',
              endedAt: Timestamp.make(150),
              steps: [
                {
                  stepId: failedStepId,
                  turnId: t1,
                  kind: 'execute',
                  label: 'npm run build',
                  status: 'failed',
                  startedAt: Timestamp.make(110),
                  endedAt: Timestamp.make(140),
                },
              ],
            }),
          ],
        };
        return Stream.make(snapshotEvent);
      }),
      SessionsRpcs.toLayerHandler('Session.getStep', () => Effect.succeed(failedStep)),
    );

    TestBed.configureTestingModule({
      imports: [WorkersPanelHost],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(WorkersPanelHost);
    fixture.componentRef.setInput('panel', {
      id: PanelId.make('panel-workers-failed'),
      spec: { _tag: 'Workers', sessionId: s1 },
    } satisfies WorkspacePanel);
    fixture.componentRef.setInput('projectId', p1);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const branch = fixture.nativeElement.querySelector(
      '[data-testid="worker-branch"]',
    ) as HTMLElement | null;
    expect(branch?.getAttribute('data-status')).toBe('failed');
    expect(branch?.getAttribute('data-join')).toBe('capped');

    const stepPill = fixture.nativeElement.querySelector(
      '[data-testid="worker-step-pill"]',
    ) as HTMLButtonElement | null;
    expect(stepPill?.getAttribute('data-status')).toBe('failed');
    stepPill?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const inspector = fixture.nativeElement.querySelector('[data-testid="workers-step-inspector"]');
    expect(inspector).not.toBeNull();
    expect(inspector.textContent).toContain('TS2322: Type mismatch');
  });

  it('shows inline error + Retry when nested Session.workersGraph fails and recovers on Retry', async () => {
    let nestedAttempts = 0;
    const handlers = SessionsRpcs.toLayerHandler('Session.workersGraph', ({ sessionId }) => {
      if (sessionId === w1) {
        nestedAttempts += 1;
        if (nestedAttempts === 1) {
          return Stream.fail(
            new SessionError({ reason: 'RemoteOffline', detail: 'Remote offline' }),
          );
        }
        const nestedSnapshot: WorkersGraphEvent = {
          _tag: 'Snapshot',
          sessionId: w1,
          turns: [],
          workers: [
            makeBranch({
              sessionId: w2,
              parentSessionId: w1,
              title: 'Recovered nested worker',
              nestedWorkerCount: 0,
              steps: [],
            }),
          ],
        };
        return Stream.make(nestedSnapshot);
      }
      const rootSnapshot: WorkersGraphEvent = {
        _tag: 'Snapshot',
        sessionId: s1,
        turns: [{ turnId: t1, label: 'Root', startedAt: Timestamp.make(50) }],
        workers: [makeBranch({ nestedWorkerCount: 1 })],
      };
      return Stream.make(rootSnapshot);
    });

    TestBed.configureTestingModule({
      imports: [WorkersPanelHost],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(WorkersPanelHost);
    fixture.componentRef.setInput('panel', {
      id: PanelId.make('panel-workers-nested-err'),
      spec: { _tag: 'Workers', sessionId: s1 },
    } satisfies WorkspacePanel);
    fixture.componentRef.setInput('projectId', p1);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const nestedToggle = fixture.nativeElement.querySelector(
      '[data-testid="worker-nested-toggle"]',
    ) as HTMLButtonElement | null;
    nestedToggle?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const nestedError = fixture.nativeElement.querySelector('[data-testid="worker-nested-error"]');
    expect(nestedError).not.toBeNull();
    expect(nestedError.textContent).toContain('Remote device offline');

    const nestedRetry = fixture.nativeElement.querySelector(
      '[data-testid="worker-nested-retry"]',
    ) as HTMLButtonElement | null;
    nestedRetry?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    expect(nestedAttempts).toBe(2);
    expect(fixture.nativeElement.querySelector('[data-testid="worker-nested-error"]')).toBeNull();
    const nestedBranches = fixture.nativeElement.querySelectorAll(
      '[data-testid="worker-nested-branch"]',
    );
    expect(nestedBranches).toHaveLength(1);
    expect(nestedBranches[0].textContent).toContain('Recovered nested worker');
  });

  it('supports roving-tabindex arrow navigation, Enter/Space activation, and layered modal Esc restoring opener focus', async () => {
    const step2 = StepId.make('step-2');
    const workers: ReadonlyArray<WorkerGraphBranch> = [
      makeBranch({
        sessionId: w1,
        title: 'Worker Alpha',
        steps: [
          {
            stepId: step1,
            turnId: t1,
            kind: 'execute',
            label: 'npm test',
            status: 'done',
            startedAt: Timestamp.make(2_000),
          },
          {
            stepId: step2,
            turnId: t1,
            kind: 'edit',
            label: 'fix.ts',
            status: 'done',
            startedAt: Timestamp.make(2_500),
          },
        ],
      }),
      makeBranch({
        sessionId: w2,
        title: 'Worker Beta',
        steps: [
          {
            stepId: StepId.make('step-b1'),
            turnId: t1,
            kind: 'read',
            label: 'read.ts',
            status: 'done',
            startedAt: Timestamp.make(3_000),
          },
        ],
      }),
    ];

    const handlers = Layer.mergeAll(
      SessionsRpcs.toLayerHandler('Session.workersGraph', () =>
        Stream.fromIterable([
          { _tag: 'Snapshot', sessionId: s1, turns: [], workers } satisfies WorkersGraphEvent,
        ]),
      ),
      SessionsRpcs.toLayerHandler('Session.getStep', () => Effect.succeed(fullStep)),
    );

    TestBed.configureTestingModule({
      imports: [WorkersPanelHost],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const tabs = TestBed.inject(Tabs);
    const closeSpy = vi.spyOn(tabs, 'closeTabOverlay');

    const fixture = TestBed.createComponent(WorkersPanelHost);
    fixture.componentRef.setInput('panel', {
      id: PanelId.make('panel-workers-kb'),
      spec: { _tag: 'Workers', sessionId: s1 },
    } satisfies WorkspacePanel);
    fixture.componentRef.setInput('projectId', p1);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const headers = fixture.nativeElement.querySelectorAll(
      '[data-testid="worker-branch-header"]',
    ) as NodeListOf<HTMLButtonElement>;
    const pills = fixture.nativeElement.querySelectorAll(
      '[data-testid="worker-step-pill"]',
    ) as NodeListOf<HTMLButtonElement>;
    expect(headers).toHaveLength(2);
    expect(pills).toHaveLength(3);
    expect(headers[0]?.getAttribute('tabindex')).toBe('0');
    expect(headers[1]?.getAttribute('tabindex')).toBe('-1');

    // ArrowRight moves from Worker Alpha header -> first step pill -> second step pill
    headers[0]?.focus();
    headers[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(pills[0]);

    // ArrowDown moves across lanes to Worker Beta's first step pill
    pills[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(pills[2]);

    // ArrowUp moves back to Worker Alpha's first step pill, Enter opens Step inspector
    pills[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(pills[0]);

    pills[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="workers-step-inspector"]'),
    ).not.toBeNull();

    // First Esc closes Step inspector without dismissing overlay
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="workers-step-inspector"]'),
    ).toBeNull();
    expect(closeSpy).not.toHaveBeenCalled();

    // Second Esc dismisses the Workers overlay
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Destroying the overlay releases pushModal and restores focus to opener
    fixture.destroy();
    fixture.nativeElement.remove();
    await flush();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('renders inline error + Retry when Session.workersGraph fails with a non-SessionError defect and recovers on Retry', async () => {
    let attempts = 0;
    const handlers = SessionsRpcs.toLayerHandler('Session.workersGraph', () => {
      attempts += 1;
      if (attempts === 1) {
        return Stream.die(new Error('transport boom'));
      }
      const snapshotEvent: WorkersGraphEvent = {
        _tag: 'Snapshot',
        sessionId: s1,
        turns: [{ turnId: t1, label: 'Fix build', startedAt: Timestamp.make(50) }],
        workers: [makeBranch()],
      };
      return Stream.make(snapshotEvent);
    });

    TestBed.configureTestingModule({
      imports: [WorkersPanelHost],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(WorkersPanelHost);
    fixture.componentRef.setInput('panel', {
      id: PanelId.make('panel-workers-defect'),
      spec: { _tag: 'Workers', sessionId: s1 },
    } satisfies WorkspacePanel);
    fixture.componentRef.setInput('projectId', p1);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const errorEl = fixture.nativeElement.querySelector('[data-testid="workers-error"]');
    expect(errorEl).not.toBeNull();
    expect(errorEl.textContent).toContain('Could not load Workers graph.');

    const retryBtn = fixture.nativeElement.querySelector(
      '[data-testid="workers-retry"]',
    ) as HTMLButtonElement | null;
    expect(retryBtn).not.toBeNull();
    retryBtn?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="workers-error"]')).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('[data-testid="worker-branch"]')).toHaveLength(1);
    expect(attempts).toBe(2);
  });
});
