import { describe, expect, it } from 'vitest';
import { CheckpointId, type RewindCheckpointSummary } from '../../../shared/sessions/rewind.rpc';
import { CompactionId, MessageId, TurnId } from '../../../shared/sessions/sessions.rpc';
import { emptyThread, type Thread } from './thread';
import { buildThreadOutline } from './thread-outline';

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
});
