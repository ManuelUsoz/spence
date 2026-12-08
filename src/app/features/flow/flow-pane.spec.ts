import { TestBed } from '@angular/core/testing';
import { Effect, Queue, Stream } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { Timestamp } from '../../../shared/projects/projects.rpc';
import {
  CompactionId,
  MessageId,
  PermissionRequestId,
  SessionError,
  SessionId,
  SessionsRpcs,
  StepId,
  TurnId,
  type SessionStreamItem,
} from '../../../shared/sessions/sessions.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { FlowPaneState } from '../../core/flow-pane';
import { Tabs } from '../../core/tabs';
import { FlowPane } from './flow-pane';

const sid = SessionId.make('session-flow-1');
const t1 = TurnId.make('turn-1');
const t2 = TurnId.make('turn-2');
const ts = (n: number) => Timestamp.make(n);

const makeSessionEventsLayer = (stream: Stream.Stream<SessionStreamItem>) =>
  makeDesktopTestLayer(SessionsRpcs.toLayerHandler('Session.events', () => stream));

describe('FlowPane', () => {
  it('shows a pill skeleton after ~150ms while loading and renders empty state when snapshot arrives with no turns', async () => {
    vi.useFakeTimers();
    try {
      let emit!: (item: SessionStreamItem) => void;
      const stream = Stream.callback<SessionStreamItem>((queue) =>
        Effect.sync(() => {
          emit = (item) => {
            Queue.offerUnsafe(queue, item);
          };
        }),
      );

      TestBed.configureTestingModule({
        imports: [FlowPane],
        providers: [{ provide: DESKTOP_LAYER, useValue: makeSessionEventsLayer(stream) }],
      });

      const fixture = TestBed.createComponent(FlowPane);
      fixture.componentRef.setInput('sessionId', sid);
      fixture.detectChanges();

      // Before 150ms: no skeleton yet
      expect(
        fixture.nativeElement.querySelector('[data-testid="flow-timeline-skeleton"]'),
      ).toBeNull();

      // After 160ms: skeleton appears
      await vi.advanceTimersByTimeAsync(160);
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('[data-testid="flow-timeline-skeleton"]'),
      ).not.toBeNull();

      // Live snapshot with 0 turns -> quiet centered empty state
      emit({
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
        },
      });
      await vi.advanceTimersByTimeAsync(10);
      fixture.detectChanges();

      expect(
        fixture.nativeElement.querySelector('[data-testid="flow-empty-state"]'),
      ).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders chronological Turn pills, Agent/Model change badge, dividers, and Context strip from Session.events', async () => {
    const items: ReadonlyArray<SessionStreamItem> = [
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
          at: ts(1_050),
          item: {
            _tag: 'Message',
            id: MessageId.make('m-1'),
            turnId: t1,
            role: 'user',
            parts: [{ _tag: 'text', text: 'Inspect the build' }],
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 3,
          at: ts(5_000),
          item: { _tag: 'TurnEnded', turnId: t1, outcome: { _tag: 'done' } },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 4,
          at: ts(6_000),
          item: {
            _tag: 'Compaction',
            id: CompactionId.make('c-1'),
            status: 'done',
            summary: 'Compacted',
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 5,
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
        _tag: 'Live',
        state: {
          agentStatus: 'ready',
          status: 'working',
          options: { permissionMode: 'ask' },
          commands: [],
          queue: [],
          title: { autoIsPlaceholder: true },
          commandsLoaded: true,
          canAttachImages: false,
          imageLimits: { maxBase64Bytes: 0, maxDimensionPx: 0, maxPerMessage: 0 },
          contextUsage: { _tag: 'reported', used: 50_000, capacity: 200_000 },
        },
      },
    ];

    TestBed.configureTestingModule({
      imports: [FlowPane],
      providers: [
        { provide: DESKTOP_LAYER, useValue: makeSessionEventsLayer(Stream.fromIterable(items)) },
      ],
    });

    const fixture = TestBed.createComponent(FlowPane);
    fixture.componentRef.setInput('sessionId', sid);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 20));
    fixture.detectChanges();

    const pills = fixture.nativeElement.querySelectorAll('[data-testid="flow-pill"]');
    expect(pills.length).toBe(2);
    expect(pills[0]?.textContent).toContain('Inspect the build');
    expect(pills[1]?.textContent).toContain('opus-4');

    const dividers = fixture.nativeElement.querySelectorAll('[data-testid="flow-divider"]');
    expect(dividers.length).toBe(1);

    const contextStrip = fixture.nativeElement.querySelector('[data-testid="flow-context-strip"]');
    expect(contextStrip?.textContent).toContain('50k / 200k (25%)');
  });

  it('drills into Turn flow on Turn pill click, opens Step inspector (pausing Follow live), and jumps on Permission gate click', async () => {
    const stepId = StepId.make('step-run-1');
    const permId = PermissionRequestId.make('perm-run-1');
    const items: ReadonlyArray<SessionStreamItem> = [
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
          at: ts(1_500),
          item: {
            _tag: 'Step',
            id: stepId,
            turnId: t1,
            title: 'npm test',
            kind: 'execute',
            status: 'running',
            files: [],
            diffs: [],
            output: 'running…',
            startedAt: ts(1_500),
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 3,
          at: ts(1_600),
          item: {
            _tag: 'PermissionRequest',
            id: permId,
            turnId: t1,
            stepId,
            options: [],
            state: { _tag: 'pending' },
          },
        },
      },
      {
        _tag: 'Live',
        state: {
          agentStatus: 'ready',
          status: 'working',
          runningTurn: t1,
          options: { permissionMode: 'ask' },
          commands: [],
          queue: [],
          title: { autoIsPlaceholder: true },
          commandsLoaded: true,
          canAttachImages: false,
          imageLimits: { maxBase64Bytes: 0, maxDimensionPx: 0, maxPerMessage: 0 },
        },
      },
    ];

    TestBed.configureTestingModule({
      imports: [FlowPane],
      providers: [
        { provide: DESKTOP_LAYER, useValue: makeSessionEventsLayer(Stream.fromIterable(items)) },
      ],
    });

    const flowPane = TestBed.inject(FlowPaneState);
    const fixture = TestBed.createComponent(FlowPane);
    fixture.componentRef.setInput('sessionId', sid);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 20));
    fixture.detectChanges();

    // Click Turn pill in Session flow -> drills into Turn flow
    const turnPill = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${t1}"]`,
    ) as HTMLButtonElement | null;
    expect(turnPill).not.toBeNull();
    turnPill?.click();
    fixture.detectChanges();

    expect(flowPane.selectedTurnId(sid)).toBe(t1);
    expect(
      fixture.nativeElement.querySelector('[data-testid="flow-back-to-session"]'),
    ).not.toBeNull();

    // Enable Follow live, then click Step pill -> opens inspector and pauses Follow live
    flowPane.setFollowLive(sid, true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="flow-follow-live"]')).toBeNull();

    const stepPill = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${stepId}"]`,
    ) as HTMLButtonElement | null;
    expect(stepPill).not.toBeNull();
    stepPill?.click();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-testid="flow-step-inspector"]'),
    ).not.toBeNull();
    expect(flowPane.isFollowLive(sid)).toBe(false);

    // Follow live pill appears and re-engages followLive on click
    const followBtn = fixture.nativeElement.querySelector(
      '[data-testid="flow-follow-live"]',
    ) as HTMLButtonElement | null;
    expect(followBtn).not.toBeNull();
    followBtn?.click();
    fixture.detectChanges();
    expect(flowPane.isFollowLive(sid)).toBe(true);

    // Permission gate badge jumps to live Permission prompt
    const gate = fixture.nativeElement.querySelector(
      '[data-testid="flow-permission-gate"]',
    ) as HTMLElement | null;
    expect(gate).not.toBeNull();
    gate?.click();
    fixture.detectChanges();
    expect(flowPane.permissionJumpRequest()?.permissionId).toBe(permId);
  });

  it('triggers Rewind request, renders outgoing Worker & Fork pills, and jumps to Thread from Turn pill, Turn flow header, and Step inspector', async () => {
    const sid = SessionId.make('session-links');
    const workerSid = SessionId.make('worker-child-1');
    const forkSid = SessionId.make('fork-child-1');
    const t1 = TurnId.make('turn-links-1');
    const stepId = StepId.make('step-links-1');
    const items: ReadonlyArray<SessionStreamItem> = [
      {
        _tag: 'Transcript',
        event: {
          seq: 1,
          at: ts(1_000),
          item: { _tag: 'TurnStarted', turnId: t1, permissionMode: 'ask' },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 2,
          at: ts(1_200),
          item: {
            _tag: 'Step',
            id: stepId,
            turnId: t1,
            kind: 'edit',
            title: 'Update layout',
            status: 'done',
            startedAt: ts(1_200),
            endedAt: ts(1_600),
            output: '',
            outputTruncated: false,
            files: [],
            diffs: [],
          },
        },
      },
      {
        _tag: 'Transcript',
        event: {
          seq: 3,
          at: ts(2_000),
          item: { _tag: 'TurnEnded', turnId: t1, outcome: { _tag: 'done' } },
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
          workers: [
            {
              sessionId: workerSid,
              title: 'Research helper',
              state: 'idle',
              turnId: t1,
              startedAt: ts(1_300),
            },
          ],
          forks: [
            {
              forkSessionId: forkSid,
              sourceTurnId: t1,
              forkTitle: 'Alternative approach',
            },
          ],
        },
      },
    ];

    TestBed.configureTestingModule({
      imports: [FlowPane],
      providers: [
        { provide: DESKTOP_LAYER, useValue: makeSessionEventsLayer(Stream.fromIterable(items)) },
      ],
    });

    const flowPane = TestBed.inject(FlowPaneState);
    const fixture = TestBed.createComponent(FlowPane);
    fixture.componentRef.setInput('sessionId', sid);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 20));
    fixture.detectChanges();

    // Outgoing Worker and Fork pills render in Session flow
    expect(
      fixture.nativeElement.querySelector(
        `[data-testid="flow-pill"][data-pill-id="worker:${workerSid}"]`,
      ),
    ).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector(
        `[data-testid="flow-pill"][data-pill-id="fork:${forkSid}"]`,
      ),
    ).not.toBeNull();

    // Rewind checkpoint on Turn pill emits rewindRequest without drilling into Turn flow
    const rewindBtn = fixture.nativeElement.querySelector(
      `[data-testid="flow-rewind-checkpoint"][data-turn-id="${t1}"]`,
    ) as HTMLElement | null;
    expect(rewindBtn).not.toBeNull();
    rewindBtn?.click();
    fixture.detectChanges();
    expect(flowPane.rewindRequest()?.turnId).toBe(t1);
    expect(flowPane.selectedTurnId(sid)).toBeNull();

    // Jump to Thread on Turn pill emits threadJumpRequest without drilling into Turn flow
    const jumpPillBtn = fixture.nativeElement.querySelector(
      `[data-testid="flow-jump-to-thread"][data-turn-id="${t1}"]`,
    ) as HTMLElement | null;
    expect(jumpPillBtn).not.toBeNull();
    jumpPillBtn?.click();
    fixture.detectChanges();
    const seq1 = flowPane.threadJumpRequest()?.seq ?? 0;
    expect(flowPane.threadJumpRequest()?.turnId).toBe(t1);
    expect(flowPane.selectedTurnId(sid)).toBeNull();

    // Drill into Turn flow -> outgoing Worker and Fork pills also appear
    const turnPill = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${t1}"]`,
    ) as HTMLButtonElement | null;
    turnPill?.click();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(
        `[data-testid="flow-pill"][data-pill-id="worker:${workerSid}"]`,
      ),
    ).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector(
        `[data-testid="flow-pill"][data-pill-id="fork:${forkSid}"]`,
      ),
    ).not.toBeNull();

    // Jump to Thread from Turn flow header
    const turnHeaderJump = fixture.nativeElement.querySelector(
      '[data-testid="flow-turn-jump-to-thread"]',
    ) as HTMLButtonElement | null;
    expect(turnHeaderJump).not.toBeNull();
    turnHeaderJump?.click();
    fixture.detectChanges();
    const seq2 = flowPane.threadJumpRequest()?.seq ?? 0;
    expect(seq2).toBeGreaterThan(seq1);
    expect(flowPane.threadJumpRequest()?.turnId).toBe(t1);

    // Open Step inspector and Jump to Thread from Step inspector
    const stepPill = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${stepId}"]`,
    ) as HTMLButtonElement | null;
    stepPill?.click();
    fixture.detectChanges();

    const stepJump = fixture.nativeElement.querySelector(
      '[data-testid="flow-step-jump-to-thread"]',
    ) as HTMLButtonElement | null;
    expect(stepJump).not.toBeNull();
    stepJump?.click();
    fixture.detectChanges();
    expect(flowPane.threadJumpRequest()?.seq ?? 0).toBeGreaterThan(seq2);
    expect(flowPane.threadJumpRequest()?.turnId).toBe(t1);
  });

  it('renders inline Remote device offline + Retry on RemoteOffline SessionError and recovers on Retry', async () => {
    let attempts = 0;
    const handlers = SessionsRpcs.toLayerHandler('Session.events', () => {
      attempts += 1;
      if (attempts === 1) {
        return Stream.fail(
          new SessionError({ reason: 'RemoteOffline', detail: 'Device is offline' }),
        );
      }
      return Stream.fromIterable<SessionStreamItem>([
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
          },
        },
      ]);
    });

    TestBed.configureTestingModule({
      imports: [FlowPane],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(FlowPane);
    fixture.componentRef.setInput('sessionId', sid);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();

    const errorEl = fixture.nativeElement.querySelector('[data-testid="flow-error"]');
    expect(errorEl).not.toBeNull();
    expect(errorEl.textContent).toContain('Remote device offline');

    const retryBtn = fixture.nativeElement.querySelector(
      '[data-testid="flow-retry"]',
    ) as HTMLButtonElement | null;
    expect(retryBtn).not.toBeNull();
    retryBtn?.click();
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();

    expect(attempts).toBe(2);
    expect(fixture.nativeElement.querySelector('[data-testid="flow-error"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="flow-empty-state"]')).not.toBeNull();
  });

  it('renders inline error + Retry on generic SessionError and keeps failed Steps inspectable in the drawer', async () => {
    let attempts = 0;
    const failedStepId = StepId.make('step-failed-1');
    const handlers = SessionsRpcs.toLayerHandler('Session.events', () => {
      attempts += 1;
      if (attempts === 1) {
        return Stream.fail(new SessionError({ reason: 'NotFound', detail: 'Session missing' }));
      }
      return Stream.fromIterable<SessionStreamItem>([
        {
          _tag: 'Transcript',
          event: {
            seq: 1,
            at: ts(1_000),
            item: { _tag: 'TurnStarted', turnId: t1, permissionMode: 'ask' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 2,
            at: ts(1_100),
            item: {
              _tag: 'Step',
              id: failedStepId,
              turnId: t1,
              title: 'npm test',
              kind: 'execute',
              status: 'failed',
              files: [],
              diffs: [],
              output: 'AssertionError: expected 1 to be 2',
              startedAt: ts(1_100),
              endedAt: ts(1_400),
              exitCode: 1,
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 3,
            at: ts(1_500),
            item: {
              _tag: 'TurnEnded',
              turnId: t1,
              outcome: { _tag: 'failed', reason: 'agentError', detail: 'Tests failed' },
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
          },
        },
      ]);
    });

    TestBed.configureTestingModule({
      imports: [FlowPane],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(FlowPane);
    fixture.componentRef.setInput('sessionId', sid);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();

    const errorEl = fixture.nativeElement.querySelector('[data-testid="flow-error"]');
    expect(errorEl).not.toBeNull();
    expect(errorEl.textContent).toContain('Could not load Flow.');

    const retryBtn = fixture.nativeElement.querySelector(
      '[data-testid="flow-retry"]',
    ) as HTMLButtonElement | null;
    retryBtn?.click();
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 20));
    fixture.detectChanges();

    // Drill into Turn flow and inspect the failed Step
    const turnPill = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${t1}"]`,
    ) as HTMLButtonElement | null;
    turnPill?.click();
    fixture.detectChanges();

    const failedPill = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${failedStepId}"]`,
    ) as HTMLButtonElement | null;
    expect(failedPill).not.toBeNull();
    expect(failedPill?.getAttribute('data-pill-status')).toBe('failed');

    failedPill?.click();
    fixture.detectChanges();

    const inspector = fixture.nativeElement.querySelector('[data-testid="flow-step-inspector"]');
    expect(inspector).not.toBeNull();
    expect(inspector.textContent).toContain('npm test');
  });

  it('supports roving-tabindex keyboard navigation, Backspace, layered Esc, explicit open focus, close-to-composer, and non-stealing split-Pane switches', async () => {
    const sid1 = SessionId.make('session-kb-1');
    const sid2 = SessionId.make('session-kb-2');
    const t1 = TurnId.make('turn-kb-1');
    const t2 = TurnId.make('turn-kb-2');
    const step1 = StepId.make('step-kb-1');

    const liveItem: SessionStreamItem = {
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
      },
    };

    const itemsFor = (sid: SessionId): ReadonlyArray<SessionStreamItem> =>
      sid === sid1
        ? [
            {
              _tag: 'Transcript',
              event: {
                seq: 1,
                at: ts(1_000),
                item: { _tag: 'TurnStarted', turnId: t1, permissionMode: 'ask' },
              },
            },
            {
              _tag: 'Transcript',
              event: {
                seq: 2,
                at: ts(1_100),
                item: {
                  _tag: 'Step',
                  id: step1,
                  turnId: t1,
                  kind: 'edit',
                  title: 'Edit file',
                  status: 'done',
                  startedAt: ts(1_100),
                  endedAt: ts(1_500),
                  output: '',
                  outputTruncated: false,
                  files: [],
                  diffs: [],
                },
              },
            },
            {
              _tag: 'Transcript',
              event: {
                seq: 3,
                at: ts(2_000),
                item: { _tag: 'TurnEnded', turnId: t1, outcome: { _tag: 'done' } },
              },
            },
            {
              _tag: 'Transcript',
              event: {
                seq: 4,
                at: ts(3_000),
                item: { _tag: 'TurnStarted', turnId: t2, permissionMode: 'ask' },
              },
            },
            {
              _tag: 'Transcript',
              event: {
                seq: 5,
                at: ts(4_000),
                item: { _tag: 'TurnEnded', turnId: t2, outcome: { _tag: 'done' } },
              },
            },
            liveItem,
          ]
        : [
            {
              _tag: 'Transcript',
              event: {
                seq: 1,
                at: ts(1_000),
                item: {
                  _tag: 'TurnStarted',
                  turnId: TurnId.make('turn-kb-s2'),
                  permissionMode: 'ask',
                },
              },
            },
            liveItem,
          ];

    const handlers = SessionsRpcs.toLayerHandler('Session.events', ({ sessionId }) =>
      Stream.fromIterable(itemsFor(sessionId)),
    );

    TestBed.configureTestingModule({
      imports: [FlowPane],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const flowPane = TestBed.inject(FlowPaneState);
    const fixture = TestBed.createComponent(FlowPane);
    fixture.componentRef.setInput('sessionId', sid1);
    flowPane.open(sid1, { focus: true });
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    await Promise.resolve();

    const pill1 = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${t1}"]`,
    ) as HTMLButtonElement | null;
    const pill2 = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${t2}"]`,
    ) as HTMLButtonElement | null;
    expect(pill1).not.toBeNull();
    expect(pill2).not.toBeNull();
    expect(pill1?.getAttribute('tabindex')).toBe('0');
    expect(pill2?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(pill1);

    // ArrowRight moves roving focus chronologically to Turn 2, ArrowLeft returns to Turn 1
    pill1?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(pill2);
    expect(pill2?.getAttribute('tabindex')).toBe('0');

    pill2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(pill1);

    // Enter drills into Turn 1 flow
    pill1?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();
    expect(flowPane.selectedTurnId(sid1)).toBe(t1);

    // Backspace steps back up to Session flow
    const stepPill = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${step1}"]`,
    ) as HTMLButtonElement | null;
    expect(stepPill).not.toBeNull();
    stepPill?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    fixture.detectChanges();
    await Promise.resolve();
    expect(flowPane.selectedTurnId(sid1)).toBeNull();

    // Drill back into Turn 1 and open Step inspector with Space
    flowPane.openTurn(sid1, t1);
    fixture.detectChanges();
    await Promise.resolve();
    const stepPill2 = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="${step1}"]`,
    ) as HTMLButtonElement | null;
    stepPill2?.focus();
    stepPill2?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="flow-step-inspector"]'),
    ).not.toBeNull();

    // Layered Esc 1: closes Step inspector
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    await Promise.resolve();
    expect(fixture.nativeElement.querySelector('[data-testid="flow-step-inspector"]')).toBeNull();
    expect(flowPane.selectedTurnId(sid1)).toBe(t1);

    // Layered Esc 2: peels Turn flow -> Session flow
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    await Promise.resolve();
    expect(flowPane.selectedTurnId(sid1)).toBeNull();
    expect(flowPane.isOpen(sid1)).toBe(true);

    // Layered Esc 3: returns focus to Composer without closing Flow
    const beforeComposerSeq = flowPane.composerFocusRequest()?.seq ?? 0;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(flowPane.isOpen(sid1)).toBe(true);
    expect(flowPane.composerFocusRequest()?.sessionId).toBe(sid1);
    expect(flowPane.composerFocusRequest()?.seq ?? 0).toBeGreaterThan(beforeComposerSeq);

    // Closing Flow requests Composer focus
    const beforeCloseSeq = flowPane.composerFocusRequest()?.seq ?? 0;
    flowPane.close(sid1);
    expect(flowPane.composerFocusRequest()?.sessionId).toBe(sid1);
    expect(flowPane.composerFocusRequest()?.seq ?? 0).toBeGreaterThan(beforeCloseSeq);

    // Split-Pane switch to sid2 never steals focus from an external element
    const externalInput = document.createElement('button');
    document.body.appendChild(externalInput);
    externalInput.focus();
    fixture.componentRef.setInput('sessionId', sid2);
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(document.activeElement).toBe(externalInput);
    externalInput.remove();
  });

  it('opens the Workers overlay focused on that Worker when clicking an outgoing Worker pill in Turn flow', async () => {
    const workerId = SessionId.make('worker-turn-1');
    const items: ReadonlyArray<SessionStreamItem> = [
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
        _tag: 'Live',
        state: {
          agentStatus: 'ready',
          status: 'working',
          options: { permissionMode: 'ask' },
          commands: [],
          queue: [],
          title: { autoIsPlaceholder: true },
          commandsLoaded: true,
          canAttachImages: false,
          imageLimits: { maxBase64Bytes: 0, maxDimensionPx: 0, maxPerMessage: 0 },
          workers: [
            {
              sessionId: workerId,
              title: 'Run tests',
              state: 'running',
              startedAt: ts(1_200),
              turnId: t1,
            },
          ],
        },
      },
    ];

    TestBed.configureTestingModule({
      imports: [FlowPane],
      providers: [
        { provide: DESKTOP_LAYER, useValue: makeSessionEventsLayer(Stream.fromIterable(items)) },
      ],
    });

    const tabs = TestBed.inject(Tabs);
    const openWorkersSpy = vi.spyOn(tabs, 'openWorkersPanel');
    const flowPane = TestBed.inject(FlowPaneState);
    flowPane.openTurn(sid, t1);

    const fixture = TestBed.createComponent(FlowPane);
    fixture.componentRef.setInput('sessionId', sid);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 20));
    fixture.detectChanges();

    const workerPill = fixture.nativeElement.querySelector(
      `[data-testid="flow-pill"][data-pill-id="worker:${workerId}"]`,
    ) as HTMLButtonElement | null;
    expect(workerPill).not.toBeNull();
    workerPill?.click();
    fixture.detectChanges();

    expect(openWorkersSpy).toHaveBeenCalledWith(sid, undefined, undefined, workerId);
  });

  it('renders inline error + Retry when Session.events fails with a non-SessionError defect and recovers on Retry', async () => {
    let attempts = 0;
    const layer = makeDesktopTestLayer(
      SessionsRpcs.toLayerHandler('Session.events', () => {
        attempts += 1;
        if (attempts === 1) {
          return Stream.die(new Error('transport boom'));
        }
        return Stream.make({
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
          },
        } satisfies SessionStreamItem);
      }),
    );

    TestBed.configureTestingModule({
      imports: [FlowPane],
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });

    const fixture = TestBed.createComponent(FlowPane);
    fixture.componentRef.setInput('sessionId', sid);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 25));
    fixture.detectChanges();

    const errorEl = fixture.nativeElement.querySelector('[data-testid="flow-error"]');
    expect(errorEl).not.toBeNull();
    expect(errorEl.textContent).toContain('Could not load Flow.');

    const retryBtn = fixture.nativeElement.querySelector(
      '[data-testid="flow-retry"]',
    ) as HTMLButtonElement | null;
    expect(retryBtn).not.toBeNull();
    retryBtn?.click();
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 25));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="flow-error"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="flow-empty-state"]')).not.toBeNull();
    expect(attempts).toBe(2);
  });
});
