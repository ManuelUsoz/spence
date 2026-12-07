import { TestBed } from '@angular/core/testing';
import { Effect, Queue, Stream } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { Timestamp } from '../../../shared/projects/projects.rpc';
import {
  CompactionId,
  MessageId,
  SessionId,
  SessionsRpcs,
  TurnId,
  type SessionStreamItem,
} from '../../../shared/sessions/sessions.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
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
});
