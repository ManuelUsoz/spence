import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Effect, Layer, Queue, Stream } from 'effect';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectId, Timestamp } from '../../../shared/projects/projects.rpc';
import {
  PullRequestsRpcs,
  type ProjectPullRequestsState,
} from '../../../shared/pull-requests/pull-requests.rpc';
import {
  MessageId,
  SessionId,
  SessionsRpcs,
  TurnId,
  type ComposerDraft,
  type MessagePart,
  type SessionStreamItem,
} from '../../../shared/sessions/sessions.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { SessionView } from './session-view';

const projectId = ProjectId.make('proj-q-1');
const sessionId = SessionId.make('session-q-1');
const turn1 = TurnId.make('turn-q-1');
const turn2 = TurnId.make('turn-q-2');
const userMsgId = MessageId.make('msg-user-1');
const agentMsgId = MessageId.make('msg-agent-1');
const now = Timestamp.make(1_700_000_000_000);

const liveState = (status: 'idle' | 'working' = 'idle'): SessionStreamItem => ({
  _tag: 'Live',
  state: {
    agentStatus: 'ready',
    status,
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

const emptyPrState: ProjectPullRequestsState = {
  _tag: 'Unavailable',
  projectId,
  reason: 'NoSupportedRemote',
  detail: '',
};

const makeRect = (top: number, left: number, width: number, height: number): DOMRect => ({
  top,
  left,
  width,
  height,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  toJSON: () => ({}),
});

const selectTextNode = (node: Node, start: number, end: number): void => {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  range.getBoundingClientRect = () => makeRect(120, 100, 80, 18);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
};

describe('SessionView response quoting', () => {
  const fixtures: Array<ComponentFixture<SessionView>> = [];

  afterEach(() => {
    window.getSelection()?.removeAllRanges();
    for (const f of fixtures.splice(0)) f.destroy();
  });

  const mount = (options: {
    readonly events: ReadonlyArray<SessionStreamItem>;
    readonly eventsStream?: Stream.Stream<SessionStreamItem>;
    readonly initialDraft?: ComposerDraft;
    readonly onPrompt?: (parts: ReadonlyArray<MessagePart>) => void;
    readonly onSavedDraft?: (draft: ComposerDraft) => void;
  }) => {
    const layer = makeDesktopTestLayer(
      Layer.mergeAll(
        SessionsRpcs.toLayer({
          'Session.events': () => options.eventsStream ?? Stream.fromIterable(options.events),
          'Session.getComposer': () =>
            Effect.succeed(options.initialDraft ?? { text: '', images: [] }),
          'Session.setComposer': ({ draft }) => {
            options.onSavedDraft?.(draft);
            return Effect.void;
          },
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
        PullRequestsRpcs.toLayer({
          'HostAuth.getAccounts': () =>
            Effect.succeed({ accounts: [], secretStorageAvailable: true }),
          'HostAuth.startDeviceFlow': () => Effect.die('unused'),
          'HostAuth.pollDeviceFlow': () => Effect.die('unused'),
          'HostAuth.cancelDeviceFlow': () => Effect.void,
          'HostAuth.connectPat': () => Effect.die('unused'),
          'HostAuth.checkGhCli': () => Effect.die('unused'),
          'HostAuth.importGhCli': () => Effect.die('unused'),
          'HostAuth.verify': () => Effect.die('unused'),
          'HostAuth.disconnect': () => Effect.void,
          'PullRequests.changes': () => Stream.succeed(emptyPrState),
          'PullRequests.setActiveView': () => Effect.void,
          'PullRequests.getProjectState': () => Effect.succeed(emptyPrState),
          'PullRequests.refreshProject': () => Effect.succeed(emptyPrState),
          'PullRequests.lookupByNumber': () => Effect.die('unused'),
          'PullRequests.unpinNumber': () => Effect.void,
          'PullRequests.getDetail': () => Effect.die('unused'),
          'PullRequests.getDiff': () => Effect.die('unused'),
          'PullRequests.listViewedFiles': () => Effect.succeed({}),
          'PullRequests.setFileViewed': () => Effect.void,
          'PullRequests.prepareCreate': () => Effect.die('unused'),
          'PullRequests.draftCreate': () => Effect.die('unused'),
          'PullRequests.create': () => Effect.die('unused'),
          'PullRequests.update': () => Effect.die('unused'),
          'PullRequests.addComment': () => Effect.die('unused'),
          'PullRequests.editComment': () => Effect.die('unused'),
          'PullRequests.deleteComment': () => Effect.die('unused'),
          'PullRequests.submitReview': () => Effect.die('unused'),
          'PullRequests.deletePendingReview': () => Effect.die('unused'),
          'PullRequests.resolveThread': () => Effect.die('unused'),
          'PullRequests.unresolveThread': () => Effect.die('unused'),
          'PullRequests.merge': () => Effect.die('unused'),
          'PullRequests.setAutoMerge': () => Effect.die('unused'),
          'PullRequests.updateLocalBaseBranch': () => Effect.die('unused'),
          'PullRequests.switchToBaseBranch': () => Effect.die('unused'),
          'PullRequests.getPostMergeStatus': () => Effect.die('unused'),
          'PullRequests.getMetaReview': () => Effect.die('unused'),
          'PullRequests.runMetaReview': () => Effect.die('unused'),
          'PullRequests.reviewFile': () => Effect.die('unused'),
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

  const settledTranscript = (): ReadonlyArray<SessionStreamItem> => [
    liveState('idle'),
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
          id: userMsgId,
          turnId: turn1,
          role: 'user',
          parts: [
            { _tag: 'quote', text: 'Prior quoted excerpt', messageId: agentMsgId },
            { _tag: 'text', text: 'How does this work?' },
          ],
        },
      },
    },
    {
      _tag: 'Transcript',
      event: {
        seq: 3,
        at: now,
        item: {
          _tag: 'Message',
          id: agentMsgId,
          turnId: turn1,
          role: 'agent',
          parts: [
            {
              _tag: 'text',
              text: 'Use Effect.fn for tracing and keep handlers small.',
            },
          ],
        },
      },
    },
    {
      _tag: 'Transcript',
      event: {
        seq: 4,
        at: now,
        item: { _tag: 'TurnEnded', turnId: turn1, outcome: { _tag: 'done' } },
      },
    },
  ];

  it('shows floating Quote button only for agent selections, adds chip, clears selection, and focuses composer', async () => {
    const fixture = mount({ events: settledTranscript() });
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    // User message quotes render in the sent message bubble.
    const sentQuote = root.querySelector('[data-testid="message-quote"]');
    expect(sentQuote?.textContent?.trim()).toBe('Prior quoted excerpt');

    // Selecting text inside user message does NOT show the floating Quote button.
    const userBubble = root.querySelector('[data-testid="message-user"]');
    const userText = Array.from(userBubble?.childNodes ?? []).find(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.includes('How does'),
    );
    expect(userText).toBeDefined();
    if (userText !== undefined) {
      selectTextNode(userText, 0, 8);
      fixture.detectChanges();
      expect(root.querySelector('[data-testid="selection-quote-button"]')).toBeNull();
    }

    // Selecting text inside agent response shows floating Quote button.
    const agentBubble = root.querySelector('[data-testid="message-agent"]');
    const agentTextSpan = agentBubble?.querySelector('app-markdown-view p span');
    const agentTextNode = agentTextSpan?.firstChild;
    expect(agentTextNode?.nodeType).toBe(Node.TEXT_NODE);
    if (agentTextNode === null || agentTextNode === undefined) return;

    selectTextNode(agentTextNode, 4, 13);
    fixture.detectChanges();

    const quoteBtn = root.querySelector<HTMLButtonElement>(
      '[data-testid="selection-quote-button"]',
    );
    expect(quoteBtn).not.toBeNull();

    quoteBtn?.click();
    fixture.detectChanges();

    expect(window.getSelection()?.rangeCount ?? 0).toBe(0);
    expect(root.querySelector('[data-testid="selection-quote-button"]')).toBeNull();
    const chip = root.querySelector('[data-testid="composer-quote-chip"]');
    expect(chip?.textContent).toContain('Effect.fn');
    const textarea = root.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]');
    expect(document.activeElement).toBe(textarea);
  });

  it('supports Cmd/Ctrl+Shift+Q shortcut, multiple stacked quotes, toggle expand, remove, and sending with text', async () => {
    let sentParts: ReadonlyArray<MessagePart> | undefined;
    const savedDrafts: ComposerDraft[] = [];
    const fixture = mount({
      events: settledTranscript(),
      onPrompt: (parts) => {
        sentParts = parts;
      },
      onSavedDraft: (draft) => {
        savedDrafts.push(draft);
      },
    });
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const agentBubble = root.querySelector('[data-testid="message-agent"]');
    const agentTextNode = agentBubble?.querySelector('app-markdown-view p span')?.firstChild;
    expect(agentTextNode).toBeTruthy();
    if (agentTextNode === null || agentTextNode === undefined) return;

    // Quote first phrase via keyboard shortcut (Ctrl+Shift+Q / Meta+Shift+Q).
    selectTextNode(agentTextNode, 4, 13);
    fixture.detectChanges();
    const isMac = navigator.platform.toUpperCase().includes('MAC');
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'q',
        shiftKey: true,
        ctrlKey: !isMac,
        metaKey: isMac,
        bubbles: true,
        cancelable: true,
      }),
    );
    fixture.detectChanges();

    // Duplicate selection is ignored.
    selectTextNode(agentTextNode, 4, 13);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="selection-quote-button"]')?.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="composer-quote-chip"]')).toHaveLength(1);

    // Second distinct phrase stacks.
    selectTextNode(agentTextNode, 30, 49);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('[data-testid="selection-quote-button"]')?.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="composer-quote-chip"]')).toHaveLength(2);

    // Persisted draft includes quotes even with empty text.
    expect(savedDrafts.at(-1)?.quotes).toHaveLength(2);

    // Toggle expand on the first quote chip.
    const toggle = root.querySelector<HTMLButtonElement>('[data-testid="composer-quote-toggle"]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    toggle?.click();
    fixture.detectChanges();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');

    // Remove the second quote chip.
    const removeButtons = root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="composer-quote-remove"]',
    );
    removeButtons[1]?.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('[data-testid="composer-quote-chip"]')).toHaveLength(1);

    // Quote-only composer cannot send without typed text.
    const sendButton = root.querySelector<HTMLButtonElement>('[data-testid="send"]');
    expect(sendButton?.disabled).toBe(true);

    const textarea = root.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]');
    expect(textarea).not.toBeNull();
    if (textarea !== null) {
      textarea.value = 'Explain why';
      textarea.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }
    expect(sendButton?.disabled).toBe(false);

    sendButton?.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(sentParts).toEqual([
      { _tag: 'quote', text: 'Effect.fn', messageId: agentMsgId },
      { _tag: 'text', text: 'Explain why' },
    ]);
    expect(root.querySelectorAll('[data-testid="composer-quote-chip"]')).toHaveLength(0);
  });

  it('restores quotes from initial ComposerDraft', async () => {
    const fixture = mount({
      events: [liveState('idle')],
      initialDraft: {
        text: '',
        images: [],
        quotes: [{ text: 'Restored quote', messageId: agentMsgId }],
      },
    });
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="composer-quote-chip"]')?.textContent).toContain(
      'Restored quote',
    );
  });

  it('supports quoting during a streaming response without subsequent deltas resurrecting the cleared selection', async () => {
    const queue = Effect.runSync(Queue.unbounded<SessionStreamItem>());
    Effect.runSync(
      Queue.offerAll(queue, [
        liveState('working'),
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
              id: agentMsgId,
              turnId: turn1,
              role: 'agent',
              parts: [{ _tag: 'text', text: 'Streaming phrase here' }],
            },
          },
        },
      ]),
    );

    const fixture = mount({
      events: [],
      eventsStream: Stream.fromQueue(queue),
    });
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const agentTextNode = root.querySelector(
      '[data-testid="message-agent"] app-markdown-view p span',
    )?.firstChild;
    expect(agentTextNode?.nodeType).toBe(Node.TEXT_NODE);
    if (agentTextNode === null || agentTextNode === undefined) return;

    selectTextNode(agentTextNode, 0, 16);
    fixture.detectChanges();

    const quoteBtn = root.querySelector<HTMLButtonElement>(
      '[data-testid="selection-quote-button"]',
    );
    expect(quoteBtn).not.toBeNull();
    quoteBtn?.click();
    fixture.detectChanges();

    expect(window.getSelection()?.rangeCount ?? 0).toBe(0);
    expect(root.querySelector('[data-testid="composer-quote-chip"]')?.textContent).toContain(
      'Streaming phrase',
    );
    const textarea = root.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]');
    expect(document.activeElement).toBe(textarea);

    // Emit more streaming deltas and settle the turn; cleared selection must stay cleared.
    Effect.runSync(
      Queue.offerAll(queue, [
        {
          _tag: 'Transcript',
          event: {
            seq: 3,
            at: now,
            item: { _tag: 'MessageDelta', id: agentMsgId, text: ' and more' },
          },
        },
        {
          _tag: 'Transcript',
          event: {
            seq: 4,
            at: now,
            item: { _tag: 'TurnEnded', turnId: turn1, outcome: { _tag: 'done' } },
          },
        },
        liveState('idle'),
      ]),
    );
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();

    expect(window.getSelection()?.rangeCount ?? 0).toBe(0);
    expect(document.activeElement).toBe(textarea);
  });
});
