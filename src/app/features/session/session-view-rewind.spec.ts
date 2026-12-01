import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Queue, Stream } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { Timestamp } from '../../../shared/projects/projects.rpc';
import {
  CheckpointId,
  SessionRewindRpcs,
  type PrepareRewindResult,
  type RewindCheckpointSummary,
  type RewindResult,
} from '../../../shared/sessions/rewind.rpc';
import {
  MessageId,
  SessionId,
  SessionsRpcs,
  TurnId,
  type LiveState,
  type SessionStreamItem,
} from '../../../shared/sessions/sessions.rpc';
import { layerSessionsUnused, makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { SessionView } from './session-view';

const sessionId = SessionId.make('sess-rewind');
const turn1 = TurnId.make('turn-1');
const turn2 = TurnId.make('turn-2');

const liveState = (overrides: Partial<LiveState> = {}): SessionStreamItem => ({
  _tag: 'Live',
  state: {
    agentStatus: 'ready',
    status: 'idle',
    queue: [],
    title: { autoIsPlaceholder: false },
    options: { permissionMode: 'auto' },
    commands: [],
    commandsLoaded: true,
    canAttachImages: false,
    imageLimits: { maxBase64Bytes: 1024, maxDimensionPx: 100, maxPerMessage: 4 },
    ...overrides,
  },
});

const turnEvents = (
  turnId: TurnId,
  startSeq: number,
  userText: string,
  agentText: string,
): ReadonlyArray<SessionStreamItem> => [
  {
    _tag: 'Transcript',
    event: {
      seq: startSeq,
      at: Timestamp.make(startSeq),
      item: { _tag: 'TurnStarted', turnId, permissionMode: 'auto' },
    },
  },
  {
    _tag: 'Transcript',
    event: {
      seq: startSeq + 1,
      at: Timestamp.make(startSeq + 1),
      item: {
        _tag: 'Message',
        id: MessageId.make(`u-${startSeq}`),
        turnId,
        role: 'user',
        parts: [{ _tag: 'text', text: userText }],
      },
    },
  },
  {
    _tag: 'Transcript',
    event: {
      seq: startSeq + 2,
      at: Timestamp.make(startSeq + 2),
      item: {
        _tag: 'Message',
        id: MessageId.make(`a-${startSeq}`),
        turnId,
        role: 'agent',
        parts: [{ _tag: 'text', text: agentText }],
      },
    },
  },
  {
    _tag: 'Transcript',
    event: {
      seq: startSeq + 3,
      at: Timestamp.make(startSeq + 3),
      item: { _tag: 'TurnEnded', turnId, outcome: { _tag: 'done' } },
    },
  },
];

const mount = async (options: {
  readonly checkpoints?: ReadonlyArray<RewindCheckpointSummary>;
  readonly prepareResult?: PrepareRewindResult;
  readonly rewindResult?: RewindResult;
  readonly onRewind?: (args: { sessionId: SessionId; turnId: TurnId; token: string }) => void;
}) => {
  const queue = Effect.runSync(Queue.unbounded<SessionStreamItem>());
  Effect.runSync(
    Queue.offerAll(queue, [
      liveState(),
      ...turnEvents(turn1, 1, 'First prompt', 'First reply'),
      ...turnEvents(turn2, 5, 'Second prompt', 'Second reply'),
    ]),
  );

  const rewindSpy = vi.fn(options.onRewind ?? (() => undefined));

  const layer = makeDesktopTestLayer(
    Layer.mergeAll(
      layerSessionsUnused,
      SessionsRpcs.toLayerHandler('Session.events', () => Stream.fromQueue(queue)),
      SessionsRpcs.toLayerHandler('Session.getComposer', () =>
        Effect.succeed({ text: '', images: [] }),
      ),
      SessionsRpcs.toLayerHandler('Session.setComposer', () => Effect.void),
      SessionsRpcs.toLayerHandler('Session.listHandoffAttempts', () => Effect.succeed([])),
      SessionRewindRpcs.toLayer({
        'Session.listCheckpoints': () => Effect.succeed(options.checkpoints ?? []),
        'Session.prepareRewind': () =>
          Effect.succeed(
            options.prepareResult ?? {
              _tag: 'Rejected',
              reason: 'NoCheckpoint',
              detail: 'No checkpoint',
            },
          ),
        'Session.rewind': (args) => {
          rewindSpy(args);
          return Effect.succeed(
            options.rewindResult ?? {
              _tag: 'Rejected',
              reason: 'Stale',
              detail: 'Stale',
            },
          );
        },
      }),
    ),
  );

  TestBed.configureTestingModule({
    imports: [SessionView],
    providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
  });

  const fixture = TestBed.createComponent(SessionView);
  fixture.componentRef.setInput('sessionId', sessionId);
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve, 30));
  fixture.detectChanges();
  return { fixture, queue, rewindSpy };
};

describe('SessionView rewind', () => {
  it('shows Edit & rewind on user Messages with checkpoints, opens confirmation modal, and pre-fills Composer on confirm', async () => {
    const checkpoint: RewindCheckpointSummary = {
      id: CheckpointId.make('cp-2'),
      turnId: turn2,
      boundary: 'beforeTurn',
      createdAt: Timestamp.make(5),
      kind: 'git',
      headSha: 'abc1234',
      branch: 'main',
      available: true,
    };

    const { fixture, rewindSpy } = await mount({
      checkpoints: [checkpoint],
      prepareResult: {
        _tag: 'Ready',
        checkpointId: checkpoint.id,
        turnId: turn2,
        token: 'tok-123',
        turnsRemoved: 1,
        files: [{ path: 'src/app.ts', effect: 'Restore' }],
        commits: [{ sha: 'deadbeef1234', shortSha: 'deadbee', subject: 'Agent change' }],
        sharedSessionTitles: [],
        targetMessageParts: [{ _tag: 'text', text: 'Second prompt' }],
      },
      rewindResult: {
        _tag: 'Rewound',
        turnsRemoved: 1,
        filesRestored: 1,
        commitsRewound: 1,
        targetMessageParts: [{ _tag: 'text', text: 'Second prompt' }],
      },
    });

    const host = fixture.nativeElement as HTMLElement;
    const rewindButtons = host.querySelectorAll<HTMLButtonElement>('[data-testid="rewind-turn"]');
    expect(rewindButtons).toHaveLength(1);

    rewindButtons[0]?.click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    fixture.detectChanges();

    const dialog = document.querySelector('[data-testid="rewind-confirm-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('src/app.ts');
    expect(dialog?.textContent).toContain('deadbee');
    expect(dialog?.textContent).toContain('Agent change');

    const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="rewind-confirm"]');
    expect(confirmBtn).not.toBeNull();
    confirmBtn?.click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    fixture.detectChanges();

    expect(rewindSpy).toHaveBeenCalledWith({
      sessionId,
      turnId: turn2,
      token: 'tok-123',
    });

    const composer = host.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]');
    expect(composer?.value).toBe('Second prompt');
  });
});
