import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Effect, Layer, Stream } from 'effect';
import { afterEach, describe, expect, it } from 'vitest';
import { FilesRpcs } from '../../../shared/files/files.rpc';
import { ProjectId, Timestamp } from '../../../shared/projects/projects.rpc';
import {
  MessageId,
  SessionId,
  SessionsRpcs,
  StepId,
  TurnId,
  type MessagePart,
  type SessionStreamItem,
} from '../../../shared/sessions/sessions.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { SessionView } from './session-view';

const projectId = ProjectId.make('proj-erg-1');
const sessionId = SessionId.make('session-erg-1');
const turn1 = TurnId.make('turn-erg-1');
const turn2 = TurnId.make('turn-erg-2');
const msg1 = MessageId.make('msg-erg-1');
const msg2 = MessageId.make('msg-erg-2');
const now = Timestamp.make(1_700_000_000_000);

const liveState = (): SessionStreamItem => ({
  _tag: 'Live',
  state: {
    agentStatus: 'ready',
    status: 'idle',
    title: { autoIsPlaceholder: false },
    options: { permissionMode: 'auto' },
    commands: [],
    commandsLoaded: true,
    queue: [],
    canAttachImages: true,
    imageLimits: { maxBase64Bytes: 1000, maxDimensionPx: 100, maxPerMessage: 2 },
    agentName: 'Claude',
  },
});

const getTextarea = (fixture: ComponentFixture<SessionView>): HTMLTextAreaElement => {
  const el = fixture.nativeElement.querySelector('[data-testid="composer-input"]');
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('Expected composer textarea');
  return el;
};

const flush = async (fixture: ComponentFixture<SessionView>): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  fixture.detectChanges();
};

describe('SessionView Chat & Composer ergonomics', () => {
  const fixtures: Array<ComponentFixture<SessionView>> = [];

  afterEach(() => {
    for (const f of fixtures.splice(0)) f.destroy();
  });

  const mount = (options: {
    readonly events?: ReadonlyArray<SessionStreamItem>;
    readonly onPrompt?: (parts: ReadonlyArray<MessagePart>) => void;
    readonly onFileSearch?: (query: string) => ReadonlyArray<string>;
  }) => {
    const layer = makeDesktopTestLayer(
      Layer.mergeAll(
        SessionsRpcs.toLayer({
          'Session.events': () => Stream.fromIterable([liveState(), ...(options.events ?? [])]),
          'Session.getComposer': () => Effect.succeed({ text: '', images: [] }),
          'Session.setComposer': () => Effect.void,
          'Session.prompt': ({ parts }) => {
            options.onPrompt?.(parts);
            return Effect.succeed(turn2);
          },
          'Session.changes': () => Stream.empty,
          'Session.list': () => Effect.succeed([]),
          'Session.create': () => Effect.succeed(sessionId),
          'Session.setAgent': () => Effect.void,
          'Session.steer': () => Effect.void,
          'Session.enqueue': () => Effect.void,
          'Session.setQueue': () => Effect.void,
          'Session.clearQueue': () => Effect.void,
          'Session.cancel': () => Effect.void,
          'Session.stopAgent': () => Effect.succeed({ _tag: 'stopped' as const }),
          'Session.rename': () => Effect.void,
          'Session.retryAgent': () => Effect.void,
          'Session.loginAgent': () => Effect.void,
          'Session.openAgentLog': () => Effect.void,
          'Session.answerPermission': () => Effect.void,
          'Session.setOption': () => Effect.void,
          'Session.clearContext': () => Effect.void,
          'Session.compact': () => Effect.void,
          'Session.startEmptyContext': () => Effect.void,
          'Session.archive': () => Effect.void,
          'Session.moveToGroup': () => Effect.die('unused'),
          'Session.unarchive': () => Effect.void,
          'Session.setPinned': () => Effect.void,
          'Session.countWorkers': () => Effect.succeed(0),
          'Session.delete': () => Effect.void,
          'Session.prepareHandoff': () => Effect.die('unused'),
          'Session.revalidateHandoff': () => Effect.die('unused'),
          'Session.executeHandoff': () => Effect.die('unused'),
          'Session.listHandoffAttempts': () => Effect.succeed([]),
          'Session.workersGraph': () => Stream.empty,
          'Session.getStep': () => Effect.die('Session.getStep unused'),
          'Session.setTabs': () => Effect.void,
          'Session.restoreTabs': () => Effect.succeed(null),
        }),
        FilesRpcs.toLayer({
          'Files.list': () => Effect.die('unused'),
          'Files.read': () => Effect.die('unused'),
          'Files.search': ({ query }) =>
            Effect.succeed({
              _tag: 'Matches' as const,
              paths: options.onFileSearch?.(query) ?? ['src/main.ts', 'src/session.ts'],
              truncated: false,
            }),
        }),
      ),
    );

    TestBed.configureTestingModule({
      imports: [SessionView],
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });

    const fixture = TestBed.createComponent(SessionView);
    fixtures.push(fixture);
    fixture.componentRef.setInput('sessionId', sessionId);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.componentRef.setInput('focused', true);
    fixture.detectChanges();
    return fixture;
  };

  it('retries a failed Turn and offers Edit & resend when no file changes were made', async () => {
    const prompts: Array<ReadonlyArray<MessagePart>> = [];
    const fixture = mount({
      events: [
        {
          _tag: 'Transcript',
          event: {
            seq: 1,
            at: now,
            item: {
              _tag: 'Message',
              id: msg1,
              turnId: turn1,
              role: 'user',
              parts: [{ _tag: 'text', text: 'Retryable prompt' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 2,
            at: Timestamp.make(now + 10),
            item: {
              _tag: 'TurnStarted',
              turnId: turn1,
              permissionMode: 'auto',
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 3,
            at: Timestamp.make(now + 20),
            item: {
              _tag: 'TurnEnded',
              turnId: turn1,
              outcome: { _tag: 'failed', reason: 'agentError', detail: 'Network error' },
            },
          },
        },
      ],
      onPrompt: (parts) => {
        prompts.push(parts);
      },
    });
    await flush(fixture);

    const retryBtn = fixture.nativeElement.querySelector('[data-testid="retry-last-turn"]');
    const editBtn = fixture.nativeElement.querySelector('[data-testid="edit-resend-last-turn"]');
    expect(retryBtn).not.toBeNull();
    expect(editBtn).not.toBeNull();

    if (!(editBtn instanceof HTMLButtonElement)) throw new Error('Expected edit button');
    editBtn.click();
    fixture.detectChanges();
    expect(getTextarea(fixture).value).toBe('Retryable prompt');

    if (!(retryBtn instanceof HTMLButtonElement)) throw new Error('Expected retry button');
    retryBtn.click();
    await flush(fixture);

    expect(prompts).toEqual([[{ _tag: 'text', text: 'Retryable prompt' }]]);
  });

  it('hides Edit & resend when the failed Turn already modified files', async () => {
    const fixture = mount({
      events: [
        {
          _tag: 'Transcript',
          event: {
            seq: 1,
            at: now,
            item: {
              _tag: 'Message',
              id: msg1,
              turnId: turn1,
              role: 'user',
              parts: [{ _tag: 'text', text: 'Make edits' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 2,
            at: Timestamp.make(now + 10),
            item: {
              _tag: 'TurnStarted',
              turnId: turn1,
              permissionMode: 'auto',
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 3,
            at: Timestamp.make(now + 15),
            item: {
              _tag: 'Step',
              id: StepId.make('step-1'),
              turnId: turn1,
              kind: 'edit',
              title: 'Edit main.ts',
              status: 'done',
              files: ['src/main.ts'],
              diffs: [{ path: 'src/main.ts', before: 'a', after: 'b' }],
              output: '',
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 4,
            at: Timestamp.make(now + 20),
            item: {
              _tag: 'TurnEnded',
              turnId: turn1,
              outcome: { _tag: 'cancelled' },
            },
          },
        },
      ],
    });
    await flush(fixture);

    expect(fixture.nativeElement.querySelector('[data-testid="retry-last-turn"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="edit-resend-last-turn"]')).toBeNull();
  });

  it('recalls previous user prompts with Up/Down arrows when the Composer is empty', async () => {
    const fixture = mount({
      events: [
        {
          _tag: 'Transcript',
          event: {
            seq: 1,
            at: now,
            item: {
              _tag: 'Message',
              id: msg1,
              turnId: turn1,
              role: 'user',
              parts: [{ _tag: 'text', text: 'First prompt' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 2,
            at: Timestamp.make(now + 10),
            item: {
              _tag: 'Message',
              id: msg2,
              turnId: turn2,
              role: 'user',
              parts: [{ _tag: 'text', text: 'Second prompt' }],
            },
          },
        },
      ],
    });
    await flush(fixture);

    const textarea = getTextarea(fixture);
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    fixture.detectChanges();
    expect(textarea.value).toBe('Second prompt');

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    fixture.detectChanges();
    expect(textarea.value).toBe('First prompt');

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();
    expect(textarea.value).toBe('Second prompt');

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();
    expect(textarea.value).toBe('');
  });

  it('opens file-mention popover on #, inserts selected path, and ignores @#198', async () => {
    const queries: string[] = [];
    const fixture = mount({
      onFileSearch: (q) => {
        queries.push(q);
        return ['src/session-view.ts', 'src/main.ts'];
      },
    });
    await flush(fixture);

    const textarea = getTextarea(fixture);
    textarea.value = 'Check #sess please';
    textarea.setSelectionRange(11, 11);
    textarea.dispatchEvent(new Event('input'));
    await flush(fixture);

    expect(queries).toEqual(['sess']);
    expect(
      fixture.nativeElement.querySelector('[data-testid="composer-file-popover"]'),
    ).not.toBeNull();

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();

    expect(textarea.value).toBe('Check src/session-view.ts please');
    expect(fixture.nativeElement.querySelector('[data-testid="composer-file-popover"]')).toBeNull();

    textarea.value = 'Review @#198';
    textarea.setSelectionRange(12, 12);
    textarea.dispatchEvent(new Event('input'));
    await flush(fixture);

    expect(fixture.nativeElement.querySelector('[data-testid="composer-file-popover"]')).toBeNull();
  });
});
