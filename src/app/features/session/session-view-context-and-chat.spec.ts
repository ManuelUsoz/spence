import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Effect, Layer, Queue, Stream } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { ProjectId, Timestamp } from '../../../shared/projects/projects.rpc';
import {
  MessageId,
  SessionId,
  SessionsRpcs,
  TurnId,
  type ContextUsage,
  type MessagePart,
  type SessionStreamItem,
} from '../../../shared/sessions/sessions.rpc';
import { SettingsRpcs, type Settings } from '../../../shared/settings/settings.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { KEYMAP_PLATFORM } from '../../core/keymap';
import { LARGE_PASTE_CHAR_THRESHOLD } from './composer-pastes';
import { SessionView } from './session-view';

const projectId = ProjectId.make('proj-ctx-1');
const sessionId = SessionId.make('session-ctx-1');
const turn1 = TurnId.make('turn-ctx-1');
const turn2 = TurnId.make('turn-ctx-2');
const msg1 = MessageId.make('msg-ctx-1');
const msg2 = MessageId.make('msg-ctx-2');
const msg3 = MessageId.make('msg-ctx-3');
const now = Timestamp.make(1_700_000_000_000);

const baseSettings: Settings = {
  language: 'en',
  theme: 'system',
  notifications: true,
  sendMode: 'queue',
  contextNudgeThreshold: 80,
  projectOrder: { by: 'lastUsed', direction: 'desc' },
  defaultPermissionMode: 'auto',
  defaultAgent: 'claude',
  autoArchiveDays: null,
  subagents: 'workers',
  crossProjectAccess: [],
  browserAllowedOrigins: [],
  agents: {},
};

const liveState = (
  overrides: {
    readonly contextUsage?: ContextUsage;
    readonly supportsCompaction?: boolean;
    readonly activeContextId?: string;
    readonly model?: string;
  } = {},
): SessionStreamItem => ({
  _tag: 'Live',
  state: {
    agentId: AgentId.make('claude'),
    agentStatus: 'ready',
    status: 'idle',
    title: { autoIsPlaceholder: false },
    options: {
      permissionMode: 'auto',
      ...(overrides.model === undefined
        ? {}
        : {
            model: {
              value: overrides.model,
              choices: [{ id: overrides.model, name: overrides.model }],
            },
          }),
    },
    commands: [],
    commandsLoaded: true,
    queue: [],
    canAttachImages: true,
    capabilities: {
      models: true,
      effort: true,
      images: true,
      askMode: true,
      resume: true,
      contextUsage: true,
      supportsCompaction: overrides.supportsCompaction ?? true,
      supportsIsolatedSummary: true,
      modelChangePreservesContext: true,
      crossDeviceTools: true,
    },
    imageLimits: { maxBase64Bytes: 100_000, maxDimensionPx: 1000, maxPerMessage: 4 },
    agentName: 'Claude',
    ...(overrides.contextUsage === undefined ? {} : { contextUsage: overrides.contextUsage }),
    ...(overrides.activeContextId === undefined
      ? {}
      : { activeContextId: overrides.activeContextId }),
  },
});

const flush = async (fixture: ComponentFixture<SessionView>): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  fixture.detectChanges();
};

const getTextarea = (fixture: ComponentFixture<SessionView>): HTMLTextAreaElement => {
  const el = fixture.nativeElement.querySelector('[data-testid="composer-input"]');
  if (!(el instanceof HTMLTextAreaElement)) throw new Error('Expected composer textarea');
  return el;
};

describe('SessionView context management & chat polish', () => {
  const fixtures: Array<ComponentFixture<SessionView>> = [];

  afterEach(() => {
    globalThis.localStorage?.removeItem('spence:context-nudge-dismissals');
    vi.restoreAllMocks();
    for (const f of fixtures.splice(0)) f.destroy();
  });

  const mount = (options: {
    readonly contextUsage?: ContextUsage;
    readonly supportsCompaction?: boolean;
    readonly activeContextId?: string;
    readonly model?: string;
    readonly threshold?: number | null;
    readonly events?: ReadonlyArray<SessionStreamItem>;
    readonly eventStream?: Stream.Stream<SessionStreamItem>;
    readonly onCompact?: () => void;
    readonly onPrompt?: (parts: ReadonlyArray<MessagePart>) => void;
    readonly onForkPrepare?: () => void;
    readonly onForkExecute?: () => void;
  }) => {
    const settings: Settings = {
      ...baseSettings,
      contextNudgeThreshold: options.threshold === undefined ? 80 : options.threshold,
    };
    const layer = makeDesktopTestLayer(
      Layer.mergeAll(
        SettingsRpcs.toLayer({
          'Settings.get': () => Effect.succeed(settings),
          'Settings.update': () => Effect.succeed(settings),
        }),
        SessionsRpcs.toLayer({
          'Session.events': () =>
            options.eventStream ??
            Stream.fromIterable([
              liveState({
                ...(options.contextUsage === undefined
                  ? {}
                  : { contextUsage: options.contextUsage }),
                ...(options.supportsCompaction === undefined
                  ? {}
                  : { supportsCompaction: options.supportsCompaction }),
                ...(options.activeContextId === undefined
                  ? {}
                  : { activeContextId: options.activeContextId }),
                ...(options.model === undefined ? {} : { model: options.model }),
              }),
              ...(options.events ?? []),
            ]),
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
          'Session.compact': () => {
            options.onCompact?.();
            return Effect.void;
          },
          'Session.startEmptyContext': () => Effect.void,
          'Session.archive': () => Effect.void,
          'Session.moveToGroup': () => Effect.die('unused'),
          'Session.unarchive': () => Effect.void,
          'Session.setPinned': () => Effect.void,
          'Session.countWorkers': () => Effect.succeed(0),
          'Session.delete': () => Effect.void,
          'Session.prepareHandoff': ({ kind }) => {
            options.onForkPrepare?.();
            return Effect.succeed({
              kind,
              endpoint: { sessionId, turnId: turn1, turnNumber: 1, seq: 3, messageCount: 1 },
              summary: 'Fork summary',
              draftSource: 'transcriptExtract' as const,
              images: [],
              destinations: [
                {
                  agentId: AgentId.make('claude'),
                  agentName: 'Claude',
                  installed: true,
                  canRun: true,
                  capabilities: {
                    models: true,
                    effort: true,
                    images: true,
                    askMode: true,
                    resume: true,
                    contextUsage: true,
                    supportsCompaction: false,
                    supportsIsolatedSummary: true,
                    modelChangePreservesContext: true,
                    crossDeviceTools: true,
                  },
                  imageLimits: { maxBase64Bytes: 100_000, maxDimensionPx: 1000, maxPerMessage: 4 },
                  availableModels: [],
                  resolvedPermissionMode: 'auto' as const,
                  blockedImages: [],
                },
              ],
              defaultDestinationAgentId: AgentId.make('claude'),
            });
          },
          'Session.revalidateHandoff': () => Effect.die('unused'),
          'Session.executeHandoff': () => {
            options.onForkExecute?.();
            return Effect.succeed({
              _tag: 'committed' as const,
              contextId: 'ctx-fork',
              forkSessionId: SessionId.make('session-fork-1'),
            });
          },
          'Session.listHandoffAttempts': () => Effect.succeed([]),
          'Session.workersGraph': () => Stream.empty,
          'Session.getStep': () => Effect.die('Session.getStep unused'),
          'Session.setTabs': () => Effect.void,
          'Session.restoreTabs': () => Effect.succeed(null),
        }),
      ),
    );

    TestBed.configureTestingModule({
      imports: [SessionView],
      providers: [
        { provide: DESKTOP_LAYER, useValue: layer },
        { provide: KEYMAP_PLATFORM, useValue: 'other' },
      ],
    });

    const fixture = TestBed.createComponent(SessionView);
    fixtures.push(fixture);
    fixture.componentRef.setInput('sessionId', sessionId);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.componentRef.setInput('focused', true);
    fixture.detectChanges();
    return fixture;
  };

  it('shows per-Turn token and cost usage on folded and expanded Receipts', async () => {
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
              parts: [{ _tag: 'text', text: 'Summarize changes' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 2,
            at: Timestamp.make(now + 100),
            item: { _tag: 'TurnStarted', turnId: turn1, permissionMode: 'auto' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 3,
            at: Timestamp.make(now + 200),
            item: {
              _tag: 'Message',
              id: msg2,
              turnId: turn1,
              role: 'agent',
              parts: [{ _tag: 'text', text: 'All good.' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 4,
            at: Timestamp.make(now + 1500),
            item: {
              _tag: 'TurnEnded',
              turnId: turn1,
              outcome: { _tag: 'done' },
              usage: {
                inputTokens: 1200,
                outputTokens: 300,
                cachedTokens: 400,
                totalTokens: 1500,
                cost: { amount: 0.0045, currency: 'USD' },
              },
            },
          },
        },
      ],
    });
    await flush(fixture);

    const summary = fixture.nativeElement.querySelector('[data-testid="receipt-usage"]');
    expect(summary?.textContent).toContain('1.5k tok');
    expect(summary?.textContent).toContain('$0.0045');

    const trigger = fixture.nativeElement.querySelector('[hlmTraceCollapsibleTrigger]');
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('Expected receipt trigger');
    trigger.click();
    fixture.detectChanges();

    const detail = fixture.nativeElement.querySelector('[data-testid="receipt-usage-detail"]');
    expect(detail?.textContent).toContain('1,200 in');
    expect(detail?.textContent).toContain('300 out');
    expect(detail?.textContent).toContain('400 cached');
  });

  it('shows context-threshold nudge when usage crosses threshold, compacts, and dismisses', async () => {
    let compacted = 0;
    const fixture = mount({
      contextUsage: { _tag: 'reported', used: 85_000, capacity: 100_000 },
      threshold: 80,
      onCompact: () => {
        compacted += 1;
      },
    });
    await flush(fixture);

    const nudge = fixture.nativeElement.querySelector('[data-testid="context-nudge"]');
    expect(nudge?.textContent).toContain('85%');

    const compactBtn = fixture.nativeElement.querySelector('[data-testid="context-nudge-compact"]');
    if (!(compactBtn instanceof HTMLButtonElement)) throw new Error('Expected compact button');
    compactBtn.click();
    expect(compacted).toBe(1);

    const dismissBtn = fixture.nativeElement.querySelector('[data-testid="context-nudge-dismiss"]');
    if (!(dismissBtn instanceof HTMLButtonElement)) throw new Error('Expected dismiss button');
    dismissBtn.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid="context-nudge"]')).toBeNull();
  });

  it('respects threshold boundaries, Off setting, and ignores historical/waiting/unavailable/countOnly readings', async () => {
    const cases: ReadonlyArray<{
      readonly usage: ContextUsage;
      readonly threshold: number | null;
      readonly expected: boolean;
    }> = [
      {
        usage: { _tag: 'reported', used: 79_000, capacity: 100_000 },
        threshold: 80,
        expected: false,
      },
      {
        usage: { _tag: 'reported', used: 80_000, capacity: 100_000 },
        threshold: 80,
        expected: true,
      },
      {
        usage: { _tag: 'reported', used: 95_000, capacity: 100_000 },
        threshold: null,
        expected: false,
      },
      {
        usage: { _tag: 'historical', used: 90_000, capacity: 100_000 },
        threshold: 80,
        expected: false,
      },
      { usage: { _tag: 'waiting' }, threshold: 80, expected: false },
      { usage: { _tag: 'unavailable' }, threshold: 80, expected: false },
      { usage: { _tag: 'countOnly', used: 90_000 }, threshold: 80, expected: false },
    ];

    for (const c of cases) {
      TestBed.resetTestingModule();
      const fixture = mount({ contextUsage: c.usage, threshold: c.threshold });
      await flush(fixture);
      const nudge = fixture.nativeElement.querySelector('[data-testid="context-nudge"]');
      expect(nudge !== null).toBe(c.expected);
      fixture.destroy();
    }
  });

  it('triggers on first fresh report after reopen, remembers dismissal across reopen and higher reports, and re-arms on below-threshold or scope change', async () => {
    const q = Effect.runSync(Queue.unbounded<SessionStreamItem>());
    Effect.runSync(
      Queue.offer(
        q,
        liveState({
          contextUsage: { _tag: 'historical', used: 85_000, capacity: 100_000 },
          activeContextId: 'ctx-1',
          model: 'claude-sonnet',
        }),
      ),
    );

    const fixture = mount({ eventStream: Stream.fromQueue(q), threshold: 80 });
    await flush(fixture);
    // Historical reading on reopen does not trigger
    expect(fixture.nativeElement.querySelector('[data-testid="context-nudge"]')).toBeNull();

    // First fresh report at threshold triggers the nudge
    Effect.runSync(
      Queue.offer(
        q,
        liveState({
          contextUsage: { _tag: 'reported', used: 82_000, capacity: 100_000 },
          activeContextId: 'ctx-1',
          model: 'claude-sonnet',
        }),
      ),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[data-testid="context-nudge"]')).not.toBeNull();
    });

    // Dismiss the nudge
    const dismissBtn = fixture.nativeElement.querySelector('[data-testid="context-nudge-dismiss"]');
    if (!(dismissBtn instanceof HTMLButtonElement)) throw new Error('Expected dismiss button');
    dismissBtn.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="context-nudge"]')).toBeNull();

    // A higher report does NOT undo dismissal
    Effect.runSync(
      Queue.offer(
        q,
        liveState({
          contextUsage: { _tag: 'reported', used: 92_000, capacity: 100_000 },
          activeContextId: 'ctx-1',
          model: 'claude-sonnet',
        }),
      ),
    );
    await flush(fixture);
    expect(fixture.nativeElement.querySelector('[data-testid="context-nudge"]')).toBeNull();

    // Reopen (remount) with same Session, Agent context, Model, and threshold: stays dismissed
    fixture.destroy();
    TestBed.resetTestingModule();
    const reopened = mount({
      contextUsage: { _tag: 'reported', used: 92_000, capacity: 100_000 },
      activeContextId: 'ctx-1',
      model: 'claude-sonnet',
      threshold: 80,
    });
    await flush(reopened);
    expect(reopened.nativeElement.querySelector('[data-testid="context-nudge"]')).toBeNull();

    // Re-arms when Agent context changes
    reopened.destroy();
    TestBed.resetTestingModule();
    const newContext = mount({
      contextUsage: { _tag: 'reported', used: 85_000, capacity: 100_000 },
      activeContextId: 'ctx-2',
      model: 'claude-sonnet',
      threshold: 80,
    });
    await flush(newContext);
    expect(newContext.nativeElement.querySelector('[data-testid="context-nudge"]')).not.toBeNull();

    // Re-arms when Model changes
    newContext.destroy();
    TestBed.resetTestingModule();
    const newModel = mount({
      contextUsage: { _tag: 'reported', used: 85_000, capacity: 100_000 },
      activeContextId: 'ctx-1',
      model: 'claude-opus',
      threshold: 80,
    });
    await flush(newModel);
    expect(newModel.nativeElement.querySelector('[data-testid="context-nudge"]')).not.toBeNull();

    // Re-arms when threshold changes
    newModel.destroy();
    TestBed.resetTestingModule();
    const newThreshold = mount({
      contextUsage: { _tag: 'reported', used: 85_000, capacity: 100_000 },
      activeContextId: 'ctx-1',
      model: 'claude-sonnet',
      threshold: 85,
    });
    await flush(newThreshold);
    expect(
      newThreshold.nativeElement.querySelector('[data-testid="context-nudge"]'),
    ).not.toBeNull();

    // Re-arms after a fresh below-threshold report
    newThreshold.destroy();
    TestBed.resetTestingModule();
    const q2 = Effect.runSync(Queue.unbounded<SessionStreamItem>());
    Effect.runSync(
      Queue.offer(
        q2,
        liveState({
          contextUsage: { _tag: 'reported', used: 60_000, capacity: 100_000 },
          activeContextId: 'ctx-1',
          model: 'claude-sonnet',
        }),
      ),
    );
    const rearmed = mount({ eventStream: Stream.fromQueue(q2), threshold: 80 });
    await flush(rearmed);
    Effect.runSync(
      Queue.offer(
        q2,
        liveState({
          contextUsage: { _tag: 'reported', used: 84_000, capacity: 100_000 },
          activeContextId: 'ctx-1',
          model: 'claude-sonnet',
        }),
      ),
    );
    await vi.waitFor(() => {
      rearmed.detectChanges();
      expect(rearmed.nativeElement.querySelector('[data-testid="context-nudge"]')).not.toBeNull();
    });
  });

  it('hides Compact when unsupported, invokes direct Fork from Fork with summary, and keeps Context ring accessible', async () => {
    let prepared = 0;
    let executed = 0;
    const fixture = mount({
      contextUsage: { _tag: 'reported', used: 85_000, capacity: 100_000 },
      supportsCompaction: false,
      threshold: 80,
      events: [
        {
          _tag: 'Transcript',
          event: {
            seq: 1,
            at: now,
            item: { _tag: 'TurnStarted', turnId: turn1, permissionMode: 'auto' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 2,
            at: now,
            item: {
              _tag: 'Message',
              id: msg1,
              turnId: turn1,
              role: 'user',
              parts: [{ _tag: 'text', text: 'hello' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 3,
            at: now,
            item: { _tag: 'TurnEnded', turnId: turn1, outcome: { _tag: 'done' } },
          },
        },
      ],
      onForkPrepare: () => {
        prepared += 1;
      },
      onForkExecute: () => {
        executed += 1;
      },
    });
    await flush(fixture);

    expect(fixture.nativeElement.querySelector('[data-testid="context-nudge"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="context-nudge-compact"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="context-ring"]')).not.toBeNull();

    const forkBtn = fixture.nativeElement.querySelector('[data-testid="context-nudge-fork"]');
    if (!(forkBtn instanceof HTMLButtonElement))
      throw new Error('Expected Fork with summary button');
    expect(forkBtn.textContent).toContain('Fork with summary');
    forkBtn.click();
    await flush(fixture);

    expect(prepared).toBe(1);
    expect(executed).toBe(1);
  });

  it('folds large pastes into Composer chips, shows attachment budget, and toggles long user messages', async () => {
    const sentPrompts: Array<ReadonlyArray<MessagePart>> = [];
    const longText = 'x'.repeat(LARGE_PASTE_CHAR_THRESHOLD + 50);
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
              parts: [{ _tag: 'text', text: longText }],
            },
          },
        },
      ],
      onPrompt: (parts) => {
        sentPrompts.push(parts);
      },
    });
    await flush(fixture);

    const toggleLong = fixture.nativeElement.querySelector('[data-testid="toggle-long-message"]');
    expect(toggleLong?.textContent).toContain('Show full message');
    if (!(toggleLong instanceof HTMLButtonElement)) throw new Error('Expected toggle button');
    toggleLong.click();
    fixture.detectChanges();
    expect(toggleLong.textContent).toContain('Show less');

    const textarea = getTextarea(fixture);
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        files: [],
        items: [],
        getData: (type: string) => (type === 'text/plain' ? longText : ''),
      },
    });
    textarea.dispatchEvent(pasteEvent);
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-testid="composer-paste-chip"]'),
    ).not.toBeNull();
    const budget = fixture.nativeElement.querySelector('[data-testid="attachment-budget"]');
    expect(budget?.textContent).toContain('1/5 pastes');

    textarea.value = 'Check this trace';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush(fixture);

    expect(sentPrompts).toEqual([[{ _tag: 'text', text: `Check this trace\n\n${longText}` }]]);
    expect(fixture.nativeElement.querySelector('[data-testid="composer-paste-chip"]')).toBeNull();
  });

  it('supports Mod+F in-thread find navigation and one-click message copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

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
              parts: [{ _tag: 'text', text: 'Inspect alpha first' }],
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
              turnId: turn1,
              role: 'agent',
              parts: [{ _tag: 'text', text: 'Found alpha in helper' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 3,
            at: Timestamp.make(now + 20),
            item: {
              _tag: 'Message',
              id: msg3,
              turnId: turn2,
              role: 'agent',
              parts: [{ _tag: 'text', text: 'Beta only' }],
            },
          },
        },
      ],
    });
    await flush(fixture);

    // One-click Copy on an agent message
    const copyBtns = fixture.nativeElement.querySelectorAll('[data-testid="copy-message"]');
    const agentCopyBtn = copyBtns[1];
    if (!(agentCopyBtn instanceof HTMLButtonElement)) throw new Error('Expected copy button');
    agentCopyBtn.click();
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith('Found alpha in helper');

    // Mod+F opens in-thread find bar
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        bubbles: true,
      }),
    );
    fixture.detectChanges();

    const findInput = fixture.nativeElement.querySelector('[data-testid="thread-find-input"]');
    if (!(findInput instanceof HTMLInputElement)) throw new Error('Expected find input');
    findInput.value = 'alpha';
    findInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-testid="thread-find-count"]')?.textContent?.trim(),
    ).toBe('1/2');
    expect(
      fixture.nativeElement
        .querySelector(`[data-message-id="${msg1}"]`)
        ?.getAttribute('data-find-active'),
    ).toBe('true');

    findInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-testid="thread-find-count"]')?.textContent?.trim(),
    ).toBe('2/2');
    expect(
      fixture.nativeElement
        .querySelector(`[data-message-id="${msg2}"]`)
        ?.getAttribute('data-find-active'),
    ).toBe('true');

    findInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="thread-find-bar"]')).toBeNull();
  });

  it('shows Receipt elapsed time (including Permission waits), verified zeroes, partial failed/cancelled Usage, and legacy Turns', async () => {
    const t0 = now;
    const t15 = Timestamp.make(t0 + 15_000);
    const t20 = Timestamp.make(t0 + 20_000);
    const t25 = Timestamp.make(t0 + 25_000);
    const turn3 = TurnId.make('turn-ctx-3');

    const fixture = mount({
      events: [
        // Turn 1: includes a Permission wait (t0 -> t15 = 15s) and verified zero Usage fields
        {
          _tag: 'Transcript',
          event: {
            seq: 1,
            at: t0,
            item: { _tag: 'TurnStarted', turnId: turn1, permissionMode: 'ask' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 2,
            at: t0,
            item: {
              _tag: 'Message',
              id: msg1,
              turnId: turn1,
              role: 'user',
              parts: [{ _tag: 'text', text: 'Run check' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 4,
            at: t15,
            item: {
              _tag: 'Message',
              id: msg2,
              turnId: turn1,
              role: 'agent',
              parts: [{ _tag: 'text', text: 'Done' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 5,
            at: t15,
            item: {
              _tag: 'TurnEnded',
              turnId: turn1,
              outcome: { _tag: 'done' },
              usage: {
                inputTokens: 0,
                outputTokens: 0,
                cachedTokens: 0,
                totalTokens: 0,
                cost: { amount: 0, currency: 'USD' },
              },
            },
          },
        },
        // Turn 2: failed Turn with partial cost-only Usage
        {
          _tag: 'Transcript',
          event: {
            seq: 6,
            at: t20,
            item: { _tag: 'TurnStarted', turnId: turn2, permissionMode: 'auto' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 7,
            at: t20,
            item: {
              _tag: 'Message',
              id: msg3,
              turnId: turn2,
              role: 'user',
              parts: [{ _tag: 'text', text: 'Retry' }],
            },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 8,
            at: t25,
            item: {
              _tag: 'TurnEnded',
              turnId: turn2,
              outcome: { _tag: 'failed', reason: 'agentError', detail: 'boom' },
              usage: { cost: { amount: 0.02, currency: 'USD' } },
            },
          },
        },
        // Turn 3: legacy Turn without usage
        {
          _tag: 'Transcript',
          event: {
            seq: 9,
            at: t25,
            item: { _tag: 'TurnStarted', turnId: turn3, permissionMode: 'auto' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 10,
            at: Timestamp.make(t25 + 3_000),
            item: {
              _tag: 'TurnEnded',
              turnId: turn3,
              outcome: { _tag: 'done' },
            },
          },
        },
      ],
    });
    await flush(fixture);

    const summaries = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll('[data-testid="receipt-summary"]'),
    );
    expect(summaries).toHaveLength(3);
    expect(summaries[0]?.textContent).toContain('00:15');
    expect(summaries[0]?.textContent).toContain('0 tok');
    expect(summaries[0]?.textContent).toContain('$0.00');

    expect(summaries[1]?.textContent).toContain('00:05');
    expect(summaries[1]?.textContent).toContain('$0.02');

    expect(summaries[2]?.textContent).toContain('00:03');
    expect(summaries[2]?.textContent).not.toContain('tok');
    expect(summaries[2]?.textContent).not.toContain('$');

    // Expanding Turn 1 receipt shows verified zeroes in detail
    summaries[0]?.click();
    fixture.detectChanges();
    const details = fixture.nativeElement.querySelectorAll('[data-testid="receipt-usage-detail"]');
    expect(details[0]?.textContent?.trim()).toBe('0 in · 0 out · 0 cached · $0.00');
  });

  it('shows comparable Context usage readings labelled Before Turn and Last reported during Turn in the Receipt and omits when absent', async () => {
    const turn1 = TurnId.make('t-ctx-1');
    const turn2 = TurnId.make('t-ctx-2');
    const turn3 = TurnId.make('t-ctx-3');
    const t0 = Timestamp.make(1_700_000_000_000);
    const t5 = Timestamp.make(t0 + 5_000);
    const t10 = Timestamp.make(t0 + 10_000);
    const t15 = Timestamp.make(t0 + 15_000);

    const fixture = mount({
      events: [
        // Turn 1: comparable readings with capacity
        {
          _tag: 'Transcript',
          event: {
            seq: 1,
            at: t0,
            item: { _tag: 'TurnStarted', turnId: turn1, permissionMode: 'auto' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 2,
            at: t5,
            item: {
              _tag: 'TurnEnded',
              turnId: turn1,
              outcome: { _tag: 'done' },
              contextUsage: {
                before: { used: 10_000, capacity: 200_000 },
                after: { used: 18_000, capacity: 200_000 },
              },
            },
          },
        },
        // Turn 2: count-only comparable readings (no capacity)
        {
          _tag: 'Transcript',
          event: {
            seq: 3,
            at: t5,
            item: { _tag: 'TurnStarted', turnId: turn2, permissionMode: 'auto' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 4,
            at: t10,
            item: {
              _tag: 'TurnEnded',
              turnId: turn2,
              outcome: { _tag: 'done' },
              contextUsage: {
                before: { used: 12_500 },
                after: { used: 15_000 },
              },
            },
          },
        },
        // Turn 3: legacy / omitted contextUsage
        {
          _tag: 'Transcript',
          event: {
            seq: 5,
            at: t10,
            item: { _tag: 'TurnStarted', turnId: turn3, permissionMode: 'auto' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 6,
            at: t15,
            item: {
              _tag: 'TurnEnded',
              turnId: turn3,
              outcome: { _tag: 'done' },
            },
          },
        },
      ],
    });
    await flush(fixture);

    const summaries = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll('[data-testid="receipt-summary"]'),
    );
    expect(summaries).toHaveLength(3);

    // Expand all three receipts
    for (const btn of summaries) btn.click();
    fixture.detectChanges();

    const contextRows = Array.from<HTMLElement>(
      fixture.nativeElement.querySelectorAll('[data-testid="receipt-context-usage"]'),
    );
    // Only Turn 1 and Turn 2 have comparable readings; Turn 3 omits it.
    expect(contextRows).toHaveLength(2);

    const row1 = contextRows[0]?.textContent ?? '';
    expect(row1).toContain('Before Turn');
    expect(row1).toContain('10.0k / 200.0k (5%)');
    expect(row1).toContain('Last reported during Turn');
    expect(row1).toContain('18.0k / 200.0k (9%)');

    const row2 = contextRows[1]?.textContent ?? '';
    expect(row2).toContain('Before Turn');
    expect(row2).toContain('12.5k tok');
    expect(row2).toContain('Last reported during Turn');
    expect(row2).toContain('15.0k tok');
  });
});
