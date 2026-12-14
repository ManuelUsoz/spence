import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckpointId, type RewindCheckpointSummary } from '../../../shared/sessions/rewind.rpc';
import {
  CompactionId,
  MessageId,
  SessionId,
  TurnId,
} from '../../../shared/sessions/sessions.rpc';
import { emptyThread, type Thread } from './thread';
import {
  buildThreadOutline,
  ThreadOutlineComponent,
  type ThreadOutlineEntry,
  type ThreadOutlineTarget,
} from './thread-outline';

describe('buildThreadOutline', () => {
  it('lists user Turns, Clear/Lost dividers, Compactions, and Rewind checkpoints in order', () => {
    const t1 = TurnId.make('t1');
    const t2 = TurnId.make('t2');
    const m1 = MessageId.make('m1');
    const m2 = MessageId.make('m2');
    const m3 = MessageId.make('m3');

    const thread: Thread = {
      ...emptyThread,
      messages: [
        {
          id: m1,
          turnId: t1,
          role: 'user',
          text: 'First prompt\nwith second line',
          images: [],
          pullRequests: [],
          issues: [],
          sessionContexts: [],
          gitContexts: [],
          terminalContexts: [],
          quotes: [],
          steer: false,
        },
        {
          id: m2,
          turnId: t1,
          role: 'agent',
          text: 'Agent reply',
          images: [],
          pullRequests: [],
          issues: [],
          sessionContexts: [],
          gitContexts: [],
          terminalContexts: [],
          quotes: [],
          steer: false,
        },
        {
          id: m3,
          turnId: t2,
          role: 'user',
          text: 'Second prompt',
          images: [],
          pullRequests: [],
          issues: [],
          sessionContexts: [],
          gitContexts: [],
          terminalContexts: [],
          quotes: [],
          steer: false,
        },
      ],
      dividers: [{ beforeIndex: 2, reason: 'cleared' }],
      asides: [
        {
          key: 'c1',
          afterMessage: m2,
          item: {
            _tag: 'Compaction',
            id: CompactionId.make('c1'),
            status: 'done',
            summary: 'compacted',
          },
        },
      ],
      outcomes: new Map([[t1, { _tag: 'done' }]]),
      running: t2,
    };

    const checkpoints = new Map<TurnId, RewindCheckpointSummary>([
      [
        t1,
        {
          id: CheckpointId.make('cp-1'),
          turnId: t1,
          boundary: 'beforeTurn',
          createdAt: 1,
          kind: 'git',
          available: true,
        },
      ],
    ]);

    const entries = buildThreadOutline(thread, checkpoints);
    expect(entries).toEqual([
      {
        kind: 'turn',
        key: `turn:${m1}`,
        turnId: t1,
        messageId: m1,
        turnNumber: 1,
        label: 'First prompt',
        hasCheckpoint: true,
        running: false,
        outcome: { _tag: 'done' },
        target: { kind: 'message', messageId: m1 },
      },
      {
        kind: 'compaction',
        key: 'compaction:c1',
        anchorMessageId: m2,
        target: { kind: 'message', messageId: m2 },
      },
      {
        kind: 'divider',
        key: 'divider:2:0',
        beforeIndex: 2,
        reason: 'cleared',
        target: { kind: 'divider', beforeIndex: 2 },
      },
      {
        kind: 'turn',
        key: `turn:${m3}`,
        turnId: t2,
        messageId: m3,
        turnNumber: 2,
        label: 'Second prompt',
        hasCheckpoint: false,
        running: true,
        target: { kind: 'message', messageId: m3 },
      },
    ]);
  });

  it('truncates long first lines and falls back to attachment labels when text is empty', () => {
    const t1 = TurnId.make('t1');
    const t2 = TurnId.make('t2');
    const m1 = MessageId.make('m1');
    const m2 = MessageId.make('m2');
    const longText = 'a'.repeat(100);

    const thread: Thread = {
      ...emptyThread,
      messages: [
        {
          id: m1,
          turnId: t1,
          role: 'user',
          text: longText,
          images: [],
          pullRequests: [],
          issues: [],
          sessionContexts: [],
          gitContexts: [],
          terminalContexts: [],
          quotes: [],
          steer: false,
        },
        {
          id: m2,
          turnId: t2,
          role: 'user',
          text: '   ',
          images: [{ _tag: 'image', mimeType: 'image/png', data: 'AQID' }],
          pullRequests: [],
          issues: [],
          sessionContexts: [],
          gitContexts: [],
          terminalContexts: [],
          quotes: [],
          steer: false,
        },
      ],
    };

    const entries = buildThreadOutline(thread, new Map());
    expect(entries).toHaveLength(2);
    expect(entries[0]?.kind === 'turn' ? entries[0].label.length : 0).toBe(72);
    expect(entries[0]?.kind === 'turn' ? entries[0].label.endsWith('…') : false).toBe(true);
    expect(entries[1]?.kind === 'turn' ? entries[1].label : '').toBe('Image');
  });

  it('excludes routine local worker responses from outline turns', () => {
    const t1 = TurnId.make('t1');
    const t2 = TurnId.make('t2');
    const m1 = MessageId.make('m1');
    const m2 = MessageId.make('m2');
    const thread: Thread = {
      ...emptyThread,
      messages: [
        {
          id: m1,
          turnId: t1,
          role: 'user',
          text: 'User prompt',
          images: [],
          pullRequests: [],
          issues: [],
          sessionContexts: [],
          gitContexts: [],
          terminalContexts: [],
          quotes: [],
          steer: false,
        },
        {
          id: m2,
          turnId: t2,
          role: 'user',
          text: 'Routine worker reply',
          from: { sessionId: SessionId.make('worker-1'), title: 'Worker', hops: 1 },
          images: [],
          pullRequests: [],
          issues: [],
          sessionContexts: [],
          gitContexts: [],
          terminalContexts: [],
          quotes: [],
          steer: false,
        },
      ],
    };

    const entries = buildThreadOutline(thread, new Map());
    expect(entries).toHaveLength(1);
    expect(entries[0]?.kind === 'turn' ? entries[0].label : '').toBe('User prompt');
  });
});

describe('ThreadOutlineComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const makeTurn = (
    num: number,
    label: string,
  ): Extract<ThreadOutlineEntry, { kind: 'turn' }> => {
    const turnId = TurnId.make(`t-${num}`);
    const messageId = MessageId.make(`m-${num}`);
    return {
      kind: 'turn',
      key: `turn:${messageId}`,
      turnId,
      messageId,
      turnNumber: num,
      label,
      hasCheckpoint: false,
      running: false,
      target: { kind: 'message', messageId },
    };
  };

  it('stays hidden on fewer than 2 turns and renders a dot rail on 2+ turns', () => {
    const fixture = TestBed.createComponent(ThreadOutlineComponent);
    fixture.componentRef.setInput('entries', [makeTurn(1, 'Only turn')]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="thread-outline"]')).toBeNull();

    const turns = [makeTurn(1, 'First prompt'), makeTurn(2, 'Second prompt')];
    fixture.componentRef.setInput('entries', turns);
    fixture.componentRef.setInput('activeMessageId', turns[0]?.messageId ?? null);
    fixture.detectChanges();

    expect(el.querySelector('[data-testid="thread-outline-toggle"]')).toBeNull();
    const dots = el.querySelectorAll<HTMLButtonElement>('[data-testid="thread-outline-dot"]');
    expect(dots).toHaveLength(2);
    expect(dots[0]?.getAttribute('data-active')).toBe('true');
    expect(dots[1]?.getAttribute('data-active')).toBeNull();
  });

  it('expands on hover, emits jump on click, and collapses after mouseleave', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(ThreadOutlineComponent);
    const turns = [makeTurn(1, 'First prompt'), makeTurn(2, 'Second prompt')];
    fixture.componentRef.setInput('entries', turns);
    fixture.detectChanges();

    const jumped: ThreadOutlineTarget[] = [];
    fixture.componentInstance.jump.subscribe((target) => jumped.push(target));

    const el = fixture.nativeElement as HTMLElement;
    const container = el.querySelector<HTMLElement>('[data-testid="thread-outline"]')!;
    expect(el.querySelector('[data-testid="thread-outline-panel"]')).toBeNull();

    container.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="thread-outline-panel"]')).not.toBeNull();

    const items = el.querySelectorAll<HTMLButtonElement>('[data-testid="thread-outline-item"]');
    expect(items).toHaveLength(2);
    items[0]?.click();
    fixture.detectChanges();
    expect(jumped).toEqual([{ kind: 'message', messageId: turns[0]?.messageId }]);
    expect(el.querySelector('[data-testid="thread-outline-panel"]')).toBeNull();

    container.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="thread-outline-panel"]')).not.toBeNull();

    container.dispatchEvent(new MouseEvent('mouseleave'));
    vi.advanceTimersByTime(150);
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="thread-outline-panel"]')).toBeNull();
  });
});
