import { DOCUMENT, NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  LOCALE_ID,
  output,
  signal,
  untracked,
  viewChild,
  type OnInit,
} from '@angular/core';
import { AgentTile } from '@ui/agent-tile';
import { HlmAlertDialogImports } from '@ui/alert-dialog';
import { HlmBadgeImports } from '@ui/badge';
import { ComposerPicker } from '@ui/composer-picker';
import { HlmKbdImports } from '@ui/kbd';
import { HlmButtonImports } from '@ui/button';
import { HlmInputImports } from '@ui/input';
import { HlmDropdownMenuImports } from '@ui/dropdown-menu';
import { HlmTextareaImports } from '@ui/textarea';
import { HlmTooltipImports } from '@ui/tooltip';
import { toast } from '@ui/toast';
import { Cause, Effect, Exit, Option, Schedule, Schema, Stream } from 'effect';
import { PermissionMode, type ProjectId } from '../../../shared/projects/projects.rpc';
import { IssueKey } from '../../../shared/issue-trackers/issue-key';
import type {
  IssueSummary,
  ProjectIssuesState,
} from '../../../shared/issue-trackers/issue-trackers.rpc';
import type { PullRequestSummary } from '../../../shared/pull-requests/pull-requests.rpc';
import { AgentId, type Agent } from '../../../shared/agents/agents.rpc';
import {
  DEFAULT_CONTEXT_POLICY,
  resolveContextPolicy,
  type ContextPolicy,
  type SendMode,
  type WorkflowKind,
} from '../../../shared/settings/settings.rpc';
import {
  MAX_COMPOSER_DIFF_COMMENTS,
  MAX_COMPOSER_PULL_REQUESTS,
  MAX_COMPOSER_QUOTES,
  STOP_AGENT_INTERRUPTED_DETAIL,
  composerContextAttachmentKey,
  composerPullRequestAttachmentKey,
  composerQuoteKey,
  type ActionOwner,
  type Command,
  type ComposerContextAttachment,
  type ComposerDiffComment,
  type ComposerDraft,
  type ComposerPullRequestAttachment,
  type ComposerQuote,
  type ForkLineage,
  type ForkTarget,
  type HandoffAttempt,
  type HandoffKind,
  type HandoffSourceEndpoint,
  type ImagePart,
  type IssueRef,
  type IssuePart,
  type MessagePart,
  type MessageId,
  type MessageSender,
  type PermissionRequestId,
  type PullRequestPart,
  type QuotePart,
  WORKFLOW_INTERRUPTED_DETAIL,
  type QueuedMessage,
  type SessionId,
  type SessionStreamItem,
  type SessionUsageSummary,
  type TurnId,
  type WorkerInfo,
} from '../../../shared/sessions/sessions.rpc';
import type { DeviceId } from '../../../shared/devices/devices.rpc';
import type { PaneId, PanelId } from '../../../shared/tabs/tabs.rpc';
import {
  ComposerBridge,
  type ComposerBridgeItem,
  type ComposerImageAttachment,
} from '../../core/composer-bridge';
import { ContextMentionsCache } from '../../core/context-mentions-cache';
import { DesktopApi } from '../../core/desktop-api';
import { DeviceScope, onDevice } from '../../core/device-scope';
import { EffectRuntime } from '../../core/effect-runtime';
import { IssuesState } from '../../core/issues-state';
import { TerminalsState } from '../../core/terminals-state';
import { isTextInputTarget, Keymap } from '../../core/keymap';
import { PullRequestsState } from '../../core/pull-requests-state';
import {
  SessionToolbar,
  type SessionOperation,
  type WorkerCrumb,
} from '../../core/session-toolbar';
import { RemoteDevices } from '../../core/remote-devices';
import { Tabs } from '../../core/tabs';
import { AgentBar } from './agent-bar';
import type { RewindCheckpointSummary } from '../../../shared/sessions/rewind.rpc';
import { HandoffDialog } from './handoff-dialog';
import { RewindDialog, type RewindReview } from './rewind-dialog';
import { MemoryLostBar } from './memory-lost-bar';
import { ComposerCarets } from './composer-carets';
import {
  activeSlashToken,
  choosePopoverPlacement,
  removeSlashToken,
  replaceSlashToken,
  splitComposerSegments,
  type PopoverPlacement,
} from './composer-commands';
import { ModelsLimitationNotices } from './limitation-notices';
import { Dock, type DockPermission } from './dock';
import { MessageImages } from './message-images';
import { MarkdownView } from '@ui/markdown';
import { isAllowedExternalUrl } from '../../../shared/links/link-policy';
import { isPullRequestUrl } from '../../../shared/pull-requests/pr-url';
import { computeHandoffBudget } from '../../../shared/sessions/handoff';
import { Receipt } from './receipt';
import { Ticker } from './ticker';
import { LiveDiffPanel, type DiffCommentAddedEvent } from './live-diff-panel';
import type { DiffPatchCommentEdit } from '@ui/diff';
import {
  addDiffComment,
  buildPromptTextWithDiffComments,
  formatDiffLineLocation,
  removeDiffComment,
  updateDiffComment,
} from './diff-comments';
import { MessageTrace } from './message-trace';
import { FLOW_PANE_VIEW, FlowPaneState } from '../../core/flow-pane';
import { ViewModeState } from '../../core/view-mode';
import { ThreadAsideComponent } from './thread-aside';
import {
  buildThreadOutline,
  ThreadOutlineComponent,
  type ThreadOutlineTarget,
} from './thread-outline';
import {
  emptyThread,
  foldThreadBatch,
  isHiddenWorkerMessage,
  runningWork,
  sessionDiffTurns,
  threadRows,
  turnWork,
  type Thread,
  type ThreadDivider,
  type ThreadMessage,
  type ThreadRow,
} from './thread';

import {
  addContextAttachment,
  contextAttachmentLabel,
  contextAttachmentTooltip,
  countAtItemsByCategory,
  gitContextPartLabel,
  rankAndFilterAtItems,
  removeContextAttachment,
  sessionContextPartLabel,
  sessionContextPartTooltip,
  terminalContextPartLabel,
  type AtPickerCategory,
  type GitMentionCandidate,
  type SessionMentionCandidate,
  type TerminalMentionCandidate,
  type UnifiedAtItem,
} from './composer-context-picker';
import {
  addPrAttachment,
  parseActiveAtMention,
  parsePrNumberQuery,
  prAttachmentLabel,
  prAttachmentTooltip,
  rankAndFilterPrs,
  removePrAttachment,
  stripAtMentionToken,
} from './composer-pr-picker';
import {
  lastTurnRecovery,
  parseActiveFileMention,
  replaceFileMentionToken,
  userPromptHistory,
} from './composer-ergonomics';
import {
  buildPromptTextWithPastes,
  isLargePaste,
  makeComposerPaste,
  MAX_COMPOSER_PASTES,
  type ComposerPaste,
} from './composer-pastes';
import {
  clearContextNudgeDismissal,
  composerAttachmentBudget,
  contextNudgeState,
  dismissContextNudge as persistContextNudgeDismissal,
  isContextNudgeDismissed,
  type ContextNudgeScope,
} from './context-budget';
import { findThreadMatches } from './thread-find';
import {
  addComposerQuote,
  computeSelectionPopoverPosition,
  extractAgentSelection,
  quoteParts,
  removeComposerQuote,
  type AgentSelection,
} from './composer-quotes';
import { ComposerStatus, type WorktreeRecovery } from './composer-status';
import { WorktreePreparation, type ComposerSubmission } from './worktree-preparation';
import { ContextRing } from './context-ring';
import { ModelPalette } from './model-palette';
import { PrLinkChip } from './pr-link-chip';
import { SendModeChip } from './send-mode-chip';
import { DeviceOfflineBar, type DeviceAway } from './device-offline-bar';
import { ImageStrip } from './image-strip';
import {
  admitImages,
  imageHeaderSize,
  imageParts,
  readCandidate,
  formatImageLimitBytes,
  type Attached,
  type Candidate,
  type Refusal,
} from './images';
import { contextSummary, sessionActions } from './session-actions';

/** How long to wait before following a stream that dropped (e.g. the port closed) again. */
const RESUBSCRIBE_AFTER = '500 millis';

/** How often the Ticker elapsed time updates while a Turn runs. */
const TICKER_INTERVAL_MS = 1000;

/** A `SessionError` means the Session itself is gone: following again would not help. */
const sessionGone = (cause: Cause.Cause<{ readonly _tag: string }>): boolean =>
  Option.exists(Cause.findErrorOption(cause), (error) => error._tag === 'SessionError');

/**
 * Follows the Session's events, handing each item to `onItem`, until the stream ends. When it drops it follows again
 * after `lastSeq()`, the last `seq` seen.
 */
const follow = Effect.fnUntraced(function* (
  sessionId: SessionId,
  lastSeq: () => number,
  onItem: (item: SessionStreamItem) => void,
) {
  const api = yield* DesktopApi;
  yield* Effect.suspend(() => {
    const afterSeq = lastSeq();
    return api['Session.events'](afterSeq === 0 ? { sessionId } : { sessionId, afterSeq }).pipe(
      Stream.runForEach((item) => Effect.sync(() => onItem(item))),
    );
  }).pipe(
    Effect.sandbox,
    Effect.retry({
      schedule: Schedule.spaced(RESUBSCRIBE_AFTER),
      while: (cause) => !sessionGone(cause),
    }),
    Effect.catch((cause) => Effect.failCause(cause)),
  );
});

const listSessionCheckpoints = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  return yield* api['Session.listCheckpoints']({ sessionId });
});

const prepareSessionRewind = Effect.fnUntraced(function* (sessionId: SessionId, turnId: TurnId) {
  const api = yield* DesktopApi;
  return yield* api['Session.prepareRewind']({ sessionId, turnId });
});

const executeSessionRewind = Effect.fnUntraced(function* (
  sessionId: SessionId,
  turnId: TurnId,
  token: string,
) {
  const api = yield* DesktopApi;
  return yield* api['Session.rewind']({ sessionId, turnId, token });
});

const sendPrompt = Effect.fnUntraced(function* (
  sessionId: SessionId,
  parts: ReadonlyArray<MessagePart>,
  workflow?: WorkflowKind,
  verificationOf?: TurnId,
  pullRequests?: ReadonlyArray<ComposerPullRequestAttachment>,
  issues?: ReadonlyArray<IssueRef>,
  contexts?: ReadonlyArray<ComposerContextAttachment>,
) {
  const api = yield* DesktopApi;
  return yield* api['Session.prompt']({
    sessionId,
    parts,
    ...(pullRequests !== undefined && pullRequests.length > 0 ? { pullRequests } : {}),
    ...(issues !== undefined && issues.length > 0 ? { issues } : {}),
    ...(contexts !== undefined && contexts.length > 0 ? { contexts } : {}),
    ...(workflow === undefined ? {} : { workflow }),
    ...(verificationOf === undefined ? {} : { verificationOf }),
  });
});

const enqueueMessage = Effect.fnUntraced(function* (
  sessionId: SessionId,
  parts: ReadonlyArray<MessagePart>,
  pullRequests?: ReadonlyArray<ComposerPullRequestAttachment>,
  issues?: ReadonlyArray<IssueRef>,
  contexts?: ReadonlyArray<ComposerContextAttachment>,
) {
  const api = yield* DesktopApi;
  yield* api['Session.enqueue']({
    sessionId,
    parts,
    ...(pullRequests !== undefined && pullRequests.length > 0 ? { pullRequests } : {}),
    ...(issues !== undefined && issues.length > 0 ? { issues } : {}),
    ...(contexts !== undefined && contexts.length > 0 ? { contexts } : {}),
  });
});

const replaceQueue = Effect.fnUntraced(function* (
  sessionId: SessionId,
  queue: ReadonlyArray<QueuedMessage>,
) {
  const api = yield* DesktopApi;
  yield* api['Session.setQueue']({ sessionId, queue });
});

const clearSessionQueue = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  yield* api['Session.clearQueue']({ sessionId });
});

const cancelTurn = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  yield* api['Session.cancel']({ sessionId });
});

const stopAgent = Effect.fnUntraced(function* (sessionId: SessionId, force?: boolean) {
  const api = yield* DesktopApi;
  return yield* api['Session.stopAgent']({
    sessionId,
    ...(force === undefined ? {} : { force }),
  });
});

const retryAgent = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  yield* api['Session.retryAgent']({ sessionId });
});

const loginAgent = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  yield* api['Session.loginAgent']({ sessionId });
});

const openAgentLog = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  yield* api['Session.openAgentLog']({ sessionId });
});

const checkProject = Effect.fnUntraced(function* (id: ProjectId) {
  const api = yield* DesktopApi;
  return yield* api['Projects.check']({ id });
});

const locateProject = Effect.fnUntraced(function* (id: ProjectId) {
  const api = yield* DesktopApi;
  return yield* api['Projects.locate']({ id });
});

const setOption = Effect.fnUntraced(function* (
  sessionId: SessionId,
  option: 'model' | 'effort',
  value: string,
) {
  const api = yield* DesktopApi;
  yield* api['Session.setOption']({ sessionId, option, value });
});

const clearContext = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  yield* api['Session.clearContext']({ sessionId });
});

const compactSession = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  yield* api['Session.compact']({ sessionId });
});

const startEmptyContext = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  yield* api['Session.startEmptyContext']({ sessionId });
});

const getComposer = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  return yield* api['Session.getComposer']({ sessionId });
});

const setComposer = Effect.fnUntraced(function* (sessionId: SessionId, draft: ComposerDraft) {
  const api = yield* DesktopApi;
  yield* api['Session.setComposer']({ sessionId, draft });
});

const openExternal = Effect.fnUntraced(function* (url: string) {
  const api = yield* DesktopApi;
  yield* api['Links.openExternal']({ url });
});

const prepareForkHandoff = Effect.fnUntraced(function* (sessionId: SessionId) {
  const api = yield* DesktopApi;
  return yield* api['Session.prepareHandoff']({ sessionId, kind: 'fork' });
});

const executeForkHandoff = Effect.fnUntraced(function* (input: {
  readonly sessionId: SessionId;
  readonly endpoint: HandoffSourceEndpoint;
  readonly targetAgentId: AgentId;
  readonly targetModel?: string;
  readonly summary: string;
  readonly selectedImageIds: ReadonlyArray<string>;
}) {
  const api = yield* DesktopApi;
  return yield* api['Session.executeHandoff']({
    ...input,
    kind: 'fork',
    allowEndpointAdvance: true,
  });
});
/** The body of a toast for one refused Image. */
const refusalToast = (refusal: Refusal, agentName: string): string => {
  switch (refusal.kind) {
    case 'notImage':
      return $localize`Only images can be attached`;
    case 'cantTake':
      return $localize`${agentName} can't take images`;
    case 'tooLarge':
    case 'tooWide':
      return $localize`${refusal.name} is too large`;
    case 'tooMany':
      return $localize`A Message can hold up to ${refusal.maxPerMessage} images`;
  }
};

const answerPermission = Effect.fnUntraced(function* (
  sessionId: SessionId,
  requestId: PermissionRequestId,
  optionId: string,
) {
  const api = yield* DesktopApi;
  yield* api['Session.answerPermission']({ sessionId, requestId, optionId });
});

const setPermissionMode = Effect.fnUntraced(function* (sessionId: SessionId, mode: PermissionMode) {
  const api = yield* DesktopApi;
  yield* api['Session.setOption']({ sessionId, option: 'permissionMode', value: mode });
});

const listAgents = Effect.fnUntraced(function* () {
  const api = yield* DesktopApi;
  return yield* api['Agents.list']();
});

const setSessionAgent = Effect.fnUntraced(function* (sessionId: SessionId, agentId: AgentId) {
  const api = yield* DesktopApi;
  yield* api['Session.setAgent']({ sessionId, agentId });
});

const isPermissionMode = Schema.is(PermissionMode);
const isAgentId = Schema.is(AgentId);

const optionOrder = (kind: 'allowOnce' | 'allowAlways' | 'rejectOnce' | 'rejectAlways'): number => {
  switch (kind) {
    case 'allowOnce':
      return 0;
    case 'allowAlways':
      return 1;
    case 'rejectOnce':
      return 2;
    case 'rejectAlways':
      return 3;
  }
};

/**
 * One Session: its thread (user and Agent Messages, with Images) and the Composer. Enter sends, Shift+Enter starts a
 * new line; Send waits while a Turn runs, and Stop asks the Agent to end it.
 */
function greetingFor(hour: number): string {
  if (hour < 5) return $localize`Good night`;
  if (hour < 12) return $localize`Good morning`;
  if (hour < 18) return $localize`Good afternoon`;
  return $localize`Good evening`;
}

@Component({
  selector: 'app-session-view',
  imports: [
    NgComponentOutlet,
    NgTemplateOutlet,
    ComposerStatus,
    HlmAlertDialogImports,
    HlmBadgeImports,
    HlmButtonImports,
    ComposerPicker,
    HlmInputImports,
    AgentTile,
    HlmDropdownMenuImports,
    HlmTextareaImports,
    HlmTooltipImports,
    ContextRing,
    ModelPalette,
    PrLinkChip,
    SendModeChip,
    ImageStrip,
    MessageImages,
    MarkdownView,
    HlmKbdImports,
    AgentBar,
    HandoffDialog,
    RewindDialog,
    MemoryLostBar,
    DeviceOfflineBar,
    Dock,
    Ticker,
    LiveDiffPanel,
    MessageTrace,
    Receipt,
    ThreadAsideComponent,
    ThreadOutlineComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'relative flex h-full min-h-0 w-full flex-col overflow-hidden transition-[min-height] duration-200 ease-out motion-reduce:transition-none',
    '[style.min-height]': "fresh() ? 'min(60vh, 560px)' : '0px'",
    '[class.justify-center]': 'fresh()',
  },
  template: `
    @if (findOpen()) {
      <div
        class="bg-popover/95 border-border text-popover-foreground absolute top-3 right-6 z-30 flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 shadow-md backdrop-blur-md"
        data-testid="thread-find-bar"
      >
        <input
          #threadFindInput
          hlmInput
          type="search"
          class="h-7 w-48 text-xs"
          placeholder="Find in thread…"
          i18n-placeholder
          aria-label="Find in thread"
          i18n-aria-label
          data-testid="thread-find-input"
          [value]="findQuery()"
          (input)="onFindInput(threadFindInput.value)"
          (keydown)="onFindKeydown($event)"
        />
        <span
          class="text-muted-foreground min-w-[3.25rem] text-center text-xs tabular-nums"
          data-testid="thread-find-count"
        >
          @if (findQuery().trim() === '') {
            0/0
          } @else if (findMatches().length === 0) {
            0/0
          } @else {
            {{ findMatchIndex() + 1 }}/{{ findMatches().length }}
          }
        </span>
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="icon"
          class="size-7"
          data-testid="thread-find-prev"
          [disabled]="findMatches().length === 0"
          (click)="stepFind(-1)"
          aria-label="Previous match"
          i18n-aria-label
        >
          ↑
        </button>
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="icon"
          class="size-7"
          data-testid="thread-find-next"
          [disabled]="findMatches().length === 0"
          (click)="stepFind(1)"
          aria-label="Next match"
          i18n-aria-label
        >
          ↓
        </button>
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="icon"
          class="size-7"
          data-testid="thread-find-close"
          (click)="closeFind()"
          aria-label="Close find"
          i18n-aria-label
        >
          ×
        </button>
      </div>
    }
    @if (flowModeActive()) {
      <div class="flex min-h-0 flex-1 overflow-hidden pt-11" data-testid="flow-mode-stage">
        <div class="flex min-h-0 min-w-0 flex-1 flex-col">
          @if (flowView; as view) {
            <ng-container
              *ngComponentOutlet="
                view;
                inputs: { sessionId: sessionId(), canSwitchToBrowser: false, embedded: true }
              "
            />
          }
        </div>
        @if (flowChatOpen()) {
          <aside
            class="border-border/60 bg-background flex min-h-0 w-[380px] max-w-[45%] shrink-0 flex-col border-l transition-[opacity,transform] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none starting:translate-x-2 starting:opacity-0 motion-reduce:starting:translate-x-0"
            data-testid="flow-side-chat"
          >
            <div
              class="border-border/60 flex h-9 shrink-0 items-center justify-between border-b px-3"
            >
              <span class="text-xs font-medium" i18n>Chat</span>
              <button
                hlmBtn
                type="button"
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground size-6 transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                data-testid="flow-side-chat-close"
                aria-label="Close chat"
                i18n-aria-label
                (click)="flowChatOpen.set(false)"
              >
                ×
              </button>
            </div>
            <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 text-[13.5px]">
              @for (msg of visibleFlowChatMessages(); track msg.id) {
                @if (msg.role === 'user') {
                  <div
                    class="bg-muted max-w-[88%] self-end rounded-[16px_16px_6px_16px] px-3 py-2 whitespace-pre-wrap"
                  >
                    {{ msg.text }}
                  </div>
                } @else {
                  <div class="text-foreground max-w-full self-start">
                    <app-markdown-view
                      [text]="msg.text"
                      [settled]="settled(msg)"
                      [isAllowedLink]="isAllowedExternalUrl"
                      (openLink)="onOpenLink($event)"
                    />
                  </div>
                }
              }
            </div>
          </aside>
        }
      </div>
    } @else {
      <app-thread-outline
        [entries]="outlineEntries()"
        [activeMessageId]="activeOutlineMessageId()"
        (jump)="jumpToOutline($event)"
      />
      <div
        #threadScroller
        class="grid min-h-0 grid-cols-[minmax(0,760px)] content-start justify-center overflow-y-auto overscroll-contain px-6"
        [class.flex-1]="!fresh()"
        data-testid="thread-scroller"
      >
        @switch (following()) {
          @case ('loading') {
            <p class="text-muted-foreground pb-4 text-sm" data-testid="session-loading" i18n>
              Opening the Session…
            </p>
          }
          @case ('failed') {
            <p class="text-destructive pb-4 text-sm" data-testid="session-unavailable" i18n>
              Could not open this Session.
            </p>
          }
        }

        <div
          class="flex flex-col gap-4 pb-4 transition-opacity"
          data-testid="thread"
          [class.opacity-60]="deviceAway() !== null"
        >
          @if (hiddenUpdateCount() > 0) {
            <button
              type="button"
              hlmBtn
              variant="ghost"
              size="sm"
              class="self-start"
              (click)="showAllUpdates.set(true)"
              data-testid="show-earlier-updates"
              i18n
            >
              Show earlier Agent updates ({{ hiddenUpdateCount() }})
            </button>
          }
          @for (row of rows(); track rowIndex($index, row)) {
            @switch (row.type) {
              @case ('message') {
                @for (divider of dividersForMessage(row.message.id); track divider.beforeIndex) {
                  <div
                    class="text-muted-foreground flex items-center gap-3 text-xs"
                    data-testid="context-divider"
                    [attr.data-divider-index]="divider.beforeIndex"
                  >
                    <span class="bg-border h-px flex-1"></span>
                    @switch (divider.reason) {
                      @case ('cleared') {
                        <span i18n>Context cleared</span>
                      }
                      @case ('lost') {
                        <span i18n>Context lost</span>
                      }
                    }
                    <span class="bg-border h-px flex-1"></span>
                  </div>
                }

                @if (row.message.from; as sender) {
                  @if (!isHiddenWorkerMessage(sender)) {
                    <div
                      class="bg-tray/50 border-border/70 text-muted-foreground w-fit max-w-[82%] self-end rounded-xl border px-3.5 py-2.5 text-[13.5px] transition-shadow duration-150 ease-out motion-reduce:transition-none"
                      [class.ring-2]="activeFindMessageId() === row.message.id"
                      [class.ring-ring]="activeFindMessageId() === row.message.id"
                      data-testid="message-from"
                      [attr.data-message-id]="row.message.id"
                      [attr.data-turn-id]="row.message.turnId"
                      [attr.data-find-active]="
                        activeFindMessageId() === row.message.id ? 'true' : null
                      "
                    >
                      <app-message-trace
                        class="border-border/50 mb-2 border-b pb-1.5"
                        [sender]="sender"
                        (openSession)="
                          openSession($event.sessionId, $event.title, $event.projectId)
                        "
                      />
                      <app-markdown-view
                        class="text-foreground leading-relaxed"
                        [text]="row.message.text"
                        [settled]="true"
                        [isAllowedLink]="isAllowedExternalUrl"
                        (openLink)="onOpenLink($event)"
                      />
                    </div>
                  }
                } @else if (row.message.role === 'user') {
                  <div
                    class="group/msg bg-muted relative max-w-[82%] self-end rounded-[18px_18px_6px_18px] px-3.5 py-2.5 text-[13.5px] wrap-anywhere whitespace-pre-wrap"
                    [class.ring-2]="activeFindMessageId() === row.message.id"
                    [class.ring-ring]="activeFindMessageId() === row.message.id"
                    data-testid="message-user"
                    [attr.data-message-id]="row.message.id"
                    [attr.data-turn-id]="row.message.turnId"
                    [attr.data-find-active]="
                      activeFindMessageId() === row.message.id ? 'true' : null
                    "
                  >
                    @if (row.message.images.length > 0) {
                      <app-message-images
                        class="mb-2"
                        [images]="row.message.images"
                        data-testid="message-images"
                      />
                    }
                    @if (row.message.pullRequests.length > 0) {
                      <div class="mb-2 flex flex-wrap gap-1.5" data-testid="message-pr-pills">
                        @for (part of row.message.pullRequests; track $index) {
                          <button
                            type="button"
                            class="bg-background/80 hover:bg-background border-border/70 text-foreground inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors"
                            data-testid="message-pr-pill"
                            [title]="prAttachmentTooltip(part)"
                            (click)="openPrPart(part)"
                          >
                            <span class="truncate">{{ prAttachmentLabel(part) }}</span>
                          </button>
                        }
                      </div>
                    }
                    @if (row.message.issues.length > 0) {
                      <div class="mb-2 flex flex-wrap gap-1.5" data-testid="message-issue-pills">
                        @for (part of row.message.issues; track $index) {
                          <button
                            type="button"
                            class="bg-background/80 hover:bg-background border-border/70 text-foreground inline-flex max-w-full items-center rounded-full border px-2.5 py-0.5 text-xs"
                            data-testid="message-issue-pill"
                            [title]="part.state"
                            (click)="openIssuePart(part)"
                          >
                            <span class="truncate">{{ issuePartLabel(part) }}</span>
                          </button>
                        }
                      </div>
                    }
                    @if (
                      row.message.sessionContexts.length > 0 ||
                      row.message.gitContexts.length > 0 ||
                      row.message.terminalContexts.length > 0
                    ) {
                      <div class="mb-2 flex flex-wrap gap-1.5" data-testid="message-context-pills">
                        @for (part of row.message.sessionContexts; track $index) {
                          <span
                            class="bg-background/80 border-border/70 text-foreground inline-flex max-w-[16rem] min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs"
                            data-testid="message-session-context-pill"
                            [title]="sessionContextPartTooltip(part)"
                          >
                            <span class="text-muted-foreground shrink-0" i18n>Session</span>
                            <span class="min-w-0 truncate">{{
                              sessionContextPartLabel(part)
                            }}</span>
                          </span>
                        }
                        @for (part of row.message.gitContexts; track $index) {
                          <span
                            class="bg-background/80 border-border/70 text-foreground inline-flex max-w-[16rem] min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs"
                            data-testid="message-git-context-pill"
                            [title]="part.summary"
                          >
                            <span class="text-muted-foreground shrink-0 font-mono text-xs"
                              >Git</span
                            >
                            <span class="min-w-0 truncate">{{ gitContextPartLabel(part) }}</span>
                          </span>
                        }
                        @for (part of row.message.terminalContexts; track $index) {
                          <span
                            class="bg-background/80 border-border/70 text-foreground inline-flex max-w-[16rem] min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs"
                            data-testid="message-terminal-context-pill"
                            [title]="part.cwd"
                          >
                            <span class="min-w-0 truncate">{{
                              terminalContextPartLabel(part)
                            }}</span>
                          </span>
                        }
                      </div>
                    }
                    @if (row.message.quotes.length > 0) {
                      <div class="mb-2 flex flex-col gap-1.5" data-testid="message-quotes">
                        @for (quote of row.message.quotes; track $index) {
                          <blockquote
                            class="border-foreground/25 bg-background/50 text-muted-foreground rounded-r-md border-s-2 px-2.5 py-1 text-xs break-words whitespace-pre-wrap"
                            data-testid="message-quote"
                          >
                            {{ quote.text }}
                          </blockquote>
                        }
                      </div>
                    }
                    @if (isLongMessage(row.message) && !isLongMessageExpanded(row.message.id)) {
                      <span class="line-clamp-6">{{ row.message.text }}</span>
                    } @else {
                      {{ row.message.text }}
                    }
                    @if (isLongMessage(row.message)) {
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground mt-1 block text-xs underline"
                        data-testid="toggle-long-message"
                        (click)="toggleLongMessage(row.message.id)"
                      >
                        @if (isLongMessageExpanded(row.message.id)) {
                          <ng-container i18n>Show less</ng-container>
                        } @else {
                          <ng-container i18n>Show full message</ng-container>
                        }
                      </button>
                    }
                    @if (row.message.text.trim() !== '' || canRewindTurn(row.message)) {
                      <div
                        class="absolute -bottom-2.5 left-2 flex items-center gap-1 opacity-0 transition-opacity group-hover/msg:opacity-100 focus-within:opacity-100"
                      >
                        @if (row.message.text.trim() !== '') {
                          <button
                            type="button"
                            class="text-muted-foreground hover:text-foreground bg-background/80 border-border/60 inline-flex size-6 items-center justify-center rounded-full border shadow-xs"
                            data-testid="copy-message"
                            [attr.aria-label]="
                              copiedMessageId() === row.message.id ? copiedLabel : copyMessageLabel
                            "
                            [title]="
                              copiedMessageId() === row.message.id ? copiedLabel : copyMessageLabel
                            "
                            (click)="copyMessage(row.message)"
                          >
                            @if (copiedMessageId() === row.message.id) {
                              <svg
                                aria-hidden="true"
                                class="size-3"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2.2"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                              >
                                <path d="M20 6 9 17l-5-5" />
                              </svg>
                            } @else {
                              <svg
                                aria-hidden="true"
                                class="size-3"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                              >
                                <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                                <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                              </svg>
                            }
                          </button>
                        }
                        @if (canRewindTurn(row.message)) {
                          <button
                            type="button"
                            class="text-muted-foreground hover:text-foreground bg-background/80 border-border/60 inline-flex size-6 items-center justify-center rounded-full border shadow-xs"
                            data-testid="rewind-turn"
                            [attr.aria-label]="editAndRewindLabel"
                            [title]="editAndRewindLabel"
                            [disabled]="rewindBusy()"
                            (click)="startRewind(row.message.turnId)"
                          >
                            <svg
                              aria-hidden="true"
                              class="size-3"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <path d="M3 7v6h6" />
                              <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
                            </svg>
                          </button>
                        }
                      </div>
                    }
                  </div>
                } @else {
                  <div
                    class="group/msg relative text-sm leading-relaxed"
                    [class.rounded-md]="activeFindMessageId() === row.message.id"
                    [class.ring-2]="activeFindMessageId() === row.message.id"
                    [class.ring-ring]="activeFindMessageId() === row.message.id"
                    data-testid="message-agent"
                    [attr.data-message-id]="row.message.id"
                    [attr.data-turn-id]="row.message.turnId"
                    [attr.data-find-active]="
                      activeFindMessageId() === row.message.id ? 'true' : null
                    "
                  >
                    @if (row.message.images.length > 0) {
                      <app-message-images
                        class="mb-2"
                        [images]="row.message.images"
                        data-testid="message-images"
                      />
                    }
                    <ng-template #prLinkChip let-url let-label="label">
                      <app-pr-link-chip
                        [url]="url"
                        [label]="label"
                        [projectId]="projectId()"
                        [settled]="settled(row.message)"
                        (openExternal)="onOpenLink($event)"
                      />
                    </ng-template>
                    <app-markdown-view
                      [text]="row.message.text"
                      [settled]="settled(row.message)"
                      [isAllowedLink]="isAllowedExternalUrl"
                      [matchLink]="isPrLinkUrl"
                      [linkTemplate]="prLinkChip"
                      (openLink)="onOpenLink($event)"
                    />
                    @if (row.message.text.trim() !== '') {
                      <div
                        class="absolute -top-3 right-0 opacity-0 transition-opacity group-hover/msg:opacity-100 focus-within:opacity-100"
                        data-testid="copy-overlay"
                      >
                        <button
                          type="button"
                          hlmBtn
                          variant="ghost"
                          size="icon"
                          class="text-muted-foreground size-6"
                          data-testid="copy-message"
                          [attr.aria-label]="
                            copiedMessageId() === row.message.id ? copiedLabel : copyMessageLabel
                          "
                          [title]="
                            copiedMessageId() === row.message.id ? copiedLabel : copyMessageLabel
                          "
                          (click)="copyMessage(row.message)"
                        >
                          @if (copiedMessageId() === row.message.id) {
                            <svg
                              aria-hidden="true"
                              class="size-3.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2.2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          } @else {
                            <svg
                              aria-hidden="true"
                              class="size-3.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                              <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                            </svg>
                          }
                        </button>
                      </div>
                    }
                  </div>
                }
              }
              @case ('ticker') {
                @if (!pendingPermission() && workForTurn(row.turnId); as work) {
                  <app-ticker
                    [work]="work"
                    [now]="now()"
                    [turnId]="row.turnId"
                    [steeringSupported]="live()?.steeringSupported === true"
                    [stopAgentReady]="stopAgentReady()"
                    [hasPendingPermission]="pendingPermission() !== null"
                    [liveDiffOpen]="liveDiffOpen()"
                    [attr.data-turn-id]="row.turnId"
                    (openFlow)="openTurnInFlow(row.turnId, true)"
                    (steer)="focusComposerForSteer()"
                    (cancel)="stop()"
                    (stopAgent)="onStopAgentClick()"
                    (toggleLiveDiff)="toggleLiveDiff(row.turnId)"
                  />
                }
              }
              @case ('aside') {
                <app-thread-aside
                  [item]="row.aside"
                  (openRecipient)="openSession($event.sessionId, $event.title, $event.projectId)"
                  [forkLineage]="forkLineage()"
                  (openSource)="onOpenForkSource($event)"
                />
              }
              @case ('outcome') {
                @switch (row.outcome._tag) {
                  @case ('cancelled') {
                    <p
                      class="text-muted-foreground text-sm"
                      data-testid="outcome"
                      [attr.data-turn-id]="row.turnId"
                    >
                      <span i18n>Stopped.</span>
                    </p>
                  }
                  @case ('refused') {
                    <p
                      class="text-muted-foreground text-sm"
                      data-testid="outcome"
                      [attr.data-turn-id]="row.turnId"
                      i18n
                    >
                      The Agent declined.
                    </p>
                  }
                  @case ('cutShort') {
                    <p
                      class="text-muted-foreground text-sm"
                      data-testid="outcome"
                      [attr.data-turn-id]="row.turnId"
                      i18n
                    >
                      The Agent hit a limit and stopped.
                    </p>
                  }
                  @case ('failed') {
                    @if (
                      row.outcome.reason === 'interrupted' &&
                      row.outcome.detail === stopAgentInterruptedDetail
                    ) {
                      <p
                        class="text-muted-foreground text-sm"
                        data-testid="outcome"
                        [attr.data-turn-id]="row.turnId"
                      >
                        <span i18n>{{ agentName() }} was stopped.</span>
                      </p>
                    } @else {
                      <div
                        class="text-destructive bg-destructive/10 text-sm whitespace-pre-wrap rounded-md px-3 py-2"
                        data-testid="outcome"
                        [attr.data-turn-id]="row.turnId"
                      >
                        @if (row.outcome.reason === 'agentStopped') {
                          <span i18n>{{ agentName() }} stopped unexpectedly</span>
                          <details>
                            <summary i18n>Details</summary>
                            <pre class="font-mono text-xs">{{ row.outcome.detail }}</pre>
                            <button
                              hlmBtn
                              type="button"
                              variant="ghost"
                              size="sm"
                              (click)="onOpenAgentLog()"
                              i18n
                            >
                              Open log
                            </button>
                          </details>
                        } @else if (row.outcome.reason === 'interrupted') {
                          @if (row.outcome.detail === workflowInterruptedDetail) {
                            <span i18n>Workflow interrupted</span>
                          } @else {
                            <span i18n>Spence closed while the Turn was running</span>
                          }
                        } @else {
                          {{ row.outcome.detail }}
                        }
                      </div>
                    }
                  }
                }
                @if (lastTurnRecovery(); as recovery) {
                  @if (recovery.turnId === row.turnId) {
                    <div
                      class="mt-1.5 flex flex-wrap items-center gap-2"
                      data-testid="last-turn-recovery"
                    >
                      <button
                        hlmBtn
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="retry-last-turn"
                        [disabled]="!canRetryLastTurn()"
                        (click)="retryLastTurn()"
                        i18n
                      >
                        Retry last Turn
                      </button>
                      @if (recovery.canEditAndResend) {
                        <button
                          hlmBtn
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-testid="edit-resend-last-turn"
                          [disabled]="sending()"
                          (click)="editAndResendLastTurn()"
                          i18n
                        >
                          Edit &amp; resend
                        </button>
                      }
                    </div>
                  }
                }
              }
              @case ('verifyAgain') {
                <button
                  hlmBtn
                  type="button"
                  variant="outline"
                  size="sm"
                  class="w-fit"
                  data-testid="verify-again"
                  [disabled]="!canVerifyAgain()"
                  (click)="verifyAgain(row.originalTurnId)"
                  i18n
                >
                  Verify again
                </button>
              }
              @case ('receipt') {
                @if (workForTurn(row.turnId); as work) {
                  <app-receipt
                    [work]="work"
                    [permissions]="thread().permissions"
                    [turnId]="row.turnId"
                    [comments]="attachedDiffComments()"
                    [canCopy]="turnHasResponse(row.turnId)"
                    [copied]="copiedTurnId() === row.turnId"
                    [canResend]="turnHasUserPrompt(row.turnId)"
                    [canEdit]="turnHasUserPrompt(row.turnId)"
                    [editLabel]="turnEditLabel(row.turnId)"
                    [canFork]="canFork() && lastFinishedTurnId() === row.turnId"
                    [forking]="forking()"
                    [busy]="running() || sending() || rewindBusy()"
                    [attr.data-turn-id]="row.turnId"
                    (openFlow)="openTurnInFlow(row.turnId, false)"
                    (openDiff)="openDiffForTurn(row.turnId)"
                    (copyTurn)="copyTurnResponse(row.turnId)"
                    (resendTurn)="resendTurn(row.turnId)"
                    (editTurn)="editTurn(row.turnId)"
                    (forkTurn)="forkSession()"
                    (addComment)="onAddDiffComment($event)"
                    (editComment)="onEditDiffComment($event)"
                    (removeComment)="onRemoveDiffComment($event)"
                  >
                    @if (workersForTurn(row.turnId); as turnWorkers) {
                      @if (turnWorkers.length > 0) {
                        <ng-container
                          *ngTemplateOutlet="workersLine; context: { workers: turnWorkers }"
                        />
                      }
                    }
                  </app-receipt>
                }
              }
              @case ('workers') {
                @if (!workForTurn(row.turnId)?.endedAt) {
                  <ng-container
                    *ngTemplateOutlet="workersLine; context: { workers: row.workers }"
                  />
                }
              }
              @case ('fork') {
                <div class="text-muted-foreground flex min-w-0 items-center gap-2 text-xs">
                  <button
                    type="button"
                    class="hover:text-foreground min-w-0 text-left [overflow-wrap:anywhere] hover:underline"
                    data-testid="fork-target-link"
                    [attr.data-fork-id]="row.fork.forkSessionId"
                    (click)="onOpenForkTarget(row.fork)"
                    i18n
                  >
                    @if (
                      row.fork.forkProjectName !== undefined &&
                      row.fork.forkProjectId !== undefined &&
                      row.fork.forkProjectId !== projectId()
                    ) {
                      Handed off to {{ row.fork.forkTitle }} · {{ row.fork.forkProjectName }}
                    } @else {
                      Forked to {{ row.fork.forkTitle }}
                    }
                  </button>
                </div>
              }
            }
          }
          @if (visiblePendingSend(); as pending) {
            <div
              class="flex max-w-[82%] flex-col items-end gap-1 self-end transition-[opacity,transform] duration-150 ease-[var(--ease-out)] starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none"
              data-testid="pending-message"
            >
              <div
                class="bg-muted/70 border-border/60 w-full rounded-[18px_18px_6px_18px] border px-3.5 py-2.5 text-[13.5px] wrap-anywhere whitespace-pre-wrap"
              >
                @if (pending.images.length > 0) {
                  <app-image-strip class="mb-2" [images]="pending.images" />
                }
                @if (pending.quotes.length > 0) {
                  <div class="mb-2 flex flex-col gap-1.5">
                    @for (quote of pending.quotes; track $index) {
                      <blockquote
                        class="border-foreground/25 bg-background/50 text-muted-foreground rounded-r-md border-s-2 px-2.5 py-1 text-xs break-words whitespace-pre-wrap"
                      >
                        {{ quote.text }}
                      </blockquote>
                    }
                  </div>
                }
                {{ pending.text }}
              </div>
              <div
                class="text-muted-foreground flex items-center gap-1.5 pe-1 text-xs"
                role="status"
              >
                <svg
                  aria-hidden="true"
                  class="size-3 shrink-0 motion-safe:animate-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                >
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
                <span i18n>Sending…</span>
              </div>
            </div>
          }
          @if (queue().length > 0) {
            <div class="flex flex-col items-end gap-2" data-testid="queue">
              @for (item of queue(); track item.id; let i = $index) {
                <div
                  class="group/queue-item bg-muted/60 border-border/80 flex max-w-[82%] flex-col gap-1.5 self-end rounded-[18px_18px_6px_18px] border border-dashed px-3.5 py-2.5 text-[13.5px] transition-[opacity,transform,background-color] duration-150 ease-[var(--ease-out)] starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none"
                  [class.bg-muted/80]="editingQueued() === item.id"
                  [class.ring-1]="dragOverQueueId() === item.id"
                  [class.ring-primary/50]="dragOverQueueId() === item.id"
                  [class.opacity-50]="draggedQueueId() === item.id"
                  data-testid="queued-message"
                  [attr.data-queue-id]="item.id"
                  [attr.draggable]="queue().length > 1 && editingQueued() !== item.id"
                  (dragstart)="onQueueDragStart($event, item.id)"
                  (dragover)="onQueueDragOver($event, item.id)"
                  (dragleave)="onQueueDragLeave(item.id)"
                  (drop)="onQueueDrop($event, item.id)"
                  (dragend)="onQueueDragEnd()"
                >
                  @if (queuedImages(item).length > 0) {
                    <app-image-strip [images]="queuedImages(item)" />
                  }
                  @if (queuedIssues(item).length > 0) {
                    <div class="flex flex-wrap gap-1.5" data-testid="queue-issue-pills">
                      @for (part of queuedIssues(item); track $index) {
                        <button
                          type="button"
                          class="bg-background/80 hover:bg-background border-border/70 text-foreground inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-xs"
                          data-testid="queue-issue-pill"
                          [title]="part.state"
                          (click)="openIssuePart(part)"
                        >
                          <span class="truncate">{{ issuePartLabel(part) }}</span>
                        </button>
                      }
                    </div>
                  }
                  @if (queuedPullRequests(item).length > 0) {
                    <div class="flex flex-wrap gap-1.5" data-testid="queue-pr-pills">
                      @for (part of queuedPullRequests(item); track $index) {
                        <button
                          type="button"
                          class="bg-background/80 hover:bg-background border-border/70 text-foreground inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs transition-colors"
                          data-testid="queue-pr-pill"
                          [title]="prAttachmentTooltip(part)"
                          (click)="openPrPart(part)"
                        >
                          <span class="truncate">{{ prAttachmentLabel(part) }}</span>
                        </button>
                      }
                    </div>
                  }
                  @if (queuedQuotes(item).length > 0) {
                    <div class="flex w-full flex-col gap-1" data-testid="queue-quotes">
                      @for (quote of queuedQuotes(item); track $index) {
                        <blockquote
                          class="border-foreground/25 bg-background/50 text-muted-foreground rounded-r-md border-s-2 px-2 py-1 text-left text-xs break-words whitespace-pre-wrap"
                          data-testid="queue-quote"
                        >
                          {{ quote.text }}
                        </blockquote>
                      }
                    </div>
                  }
                  <div class="flex min-w-0 items-start gap-2">
                    @if (editingQueued() === item.id) {
                      <input
                        hlmInput
                        data-testid="queue-edit-input"
                        class="h-7 min-w-[12rem] flex-1 text-sm"
                        [value]="queuedText(item)"
                        (keydown.enter)="
                          $event.preventDefault(); commitQueuedEdit(item, $any($event.target).value)
                        "
                        (keydown.escape)="editingQueued.set(null)"
                        (blur)="commitQueuedEdit(item, $any($event.target).value)"
                      />
                    } @else {
                      <span
                        class="text-foreground min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap"
                        [title]="queuedText(item)"
                        >{{ queuedText(item) }}</span
                      >
                    }
                    <div class="flex shrink-0 items-center gap-0.5">
                      @if (editingQueued() !== item.id && running()) {
                        <button
                          type="button"
                          class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md opacity-0 transition-[opacity,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] group-focus-within/queue-item:opacity-100 group-hover/queue-item:opacity-100 disabled:pointer-events-none disabled:opacity-30 motion-reduce:transition-none motion-reduce:active:scale-100"
                          data-testid="queue-steer"
                          [disabled]="sending()"
                          (click)="promoteQueuedToSteer(item)"
                          aria-label="Steer now"
                          i18n-aria-label
                          title="Cancel running Turn and send now"
                          i18n-title
                        >
                          <svg
                            aria-hidden="true"
                            class="size-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          >
                            <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
                          </svg>
                        </button>
                      }
                      @if (editingQueued() !== item.id) {
                        <button
                          type="button"
                          class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md opacity-0 transition-[opacity,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] group-focus-within/queue-item:opacity-100 group-hover/queue-item:opacity-100 motion-reduce:transition-none motion-reduce:active:scale-100"
                          data-testid="queue-edit"
                          (click)="editingQueued.set(item.id)"
                          aria-label="Edit"
                          i18n-aria-label
                        >
                          <svg
                            aria-hidden="true"
                            class="size-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          >
                            <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                          </svg>
                        </button>
                      }
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md opacity-0 transition-[opacity,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] group-focus-within/queue-item:opacity-100 group-hover/queue-item:opacity-100 disabled:pointer-events-none disabled:opacity-30 motion-reduce:transition-none motion-reduce:active:scale-100"
                        data-testid="queue-up"
                        [disabled]="i === 0"
                        (click)="moveQueued(item.id, -1)"
                        aria-label="Move up"
                        i18n-aria-label
                      >
                        <svg
                          aria-hidden="true"
                          class="size-3.5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        >
                          <path d="M12 19V5" />
                          <path d="m5 12 7-7 7 7" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md opacity-0 transition-[opacity,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] group-focus-within/queue-item:opacity-100 group-hover/queue-item:opacity-100 disabled:pointer-events-none disabled:opacity-30 motion-reduce:transition-none motion-reduce:active:scale-100"
                        data-testid="queue-down"
                        [disabled]="i === queue().length - 1"
                        (click)="moveQueued(item.id, 1)"
                        aria-label="Move down"
                        i18n-aria-label
                      >
                        <svg
                          aria-hidden="true"
                          class="size-3.5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        >
                          <path d="M12 5v14" />
                          <path d="m19 12-7 7-7-7" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md transition-[color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                        data-testid="queue-remove"
                        (click)="removeQueued(item.id)"
                        aria-label="Remove"
                        i18n-aria-label
                      >
                        <svg
                          aria-hidden="true"
                          class="size-3.5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        >
                          <path d="M18 6 6 18" />
                          <path d="m6 6 12 12" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>
              }
              <div class="text-muted-foreground flex items-center gap-2 pe-1 text-xs">
                <svg
                  aria-hidden="true"
                  class="size-3 shrink-0 motion-safe:animate-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                >
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                </svg>
                <span
                  class="text-foreground font-medium tabular-nums"
                  data-testid="queue-count"
                  i18n
                >
                  {{ queue().length }} queued
                </span>
                <span i18n>sends after this turn</span>
                <button
                  type="button"
                  class="text-muted-foreground hover:text-foreground cursor-pointer text-xs underline-offset-2 transition-colors hover:underline"
                  data-testid="clear-queue"
                  (click)="clearQueued()"
                  i18n
                >
                  Clear
                </button>
              </div>
            </div>
          }
          @if (canFork() && lastFinishedTurnId() === null) {
            <div
              class="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 hover:opacity-100"
              [class.opacity-100]="forking()"
              role="toolbar"
              aria-label="Turn actions"
              i18n-aria-label
              data-testid="turn-actions"
            >
              <button
                hlmBtn
                type="button"
                variant="ghost"
                size="sm"
                class="text-muted-foreground h-7 gap-1.5 px-2 text-xs"
                data-testid="turn-fork"
                [disabled]="forking()"
                (click)="forkSession()"
              >
                <svg
                  class="size-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="18" r="3" />
                  <circle cx="6" cy="6" r="3" />
                  <circle cx="18" cy="6" r="3" />
                  <path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9M12 12v3" />
                </svg>
                @if (forking()) {
                  <span i18n>Forking…</span>
                } @else {
                  <span i18n>Fork</span>
                }
              </button>
            </div>
          }
          @for (divider of trailingDividers(); track divider.beforeIndex) {
            <div
              class="text-muted-foreground flex items-center gap-3 text-xs"
              data-testid="context-divider"
            >
              <span class="bg-border h-px flex-1"></span>
              @switch (divider.reason) {
                @case ('cleared') {
                  <span i18n>Context cleared</span>
                }
                @case ('lost') {
                  <span i18n>Context lost</span>
                }
              }
              <span class="bg-border h-px flex-1"></span>
            </div>
          }
          @if (freshBoundaryType(); as boundary) {
            <div
              class="flex flex-col items-center justify-center gap-1 py-8 text-center"
              [style.min-height.px]="freshBoundaryHeight()"
              data-testid="fresh-boundary-space"
            >
              <p class="font-display text-muted-foreground text-xl">
                @if (boundary === 'cleared') {
                  <ng-container i18n>Start fresh</ng-container>
                } @else {
                  <ng-container i18n>Ready to continue</ng-container>
                }
              </p>
            </div>
          }
        </div>

        @if (running() && pendingPermission(); as pending) {
          <div
            class="flex items-center gap-2 pb-2 text-sm text-muted-foreground"
            data-testid="ticker"
          >
            <span class="size-2 rounded-full bg-[var(--attention)]"></span>
            <span i18n>Waiting for you below</span>
          </div>
        }
      </div>
    }
    @if (following() !== 'failed') {
      <div
        class="mx-auto grid w-[calc(100%-3rem)] max-w-[760px] transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none"
        [class]="fresh() ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'"
        [attr.inert]="fresh() ? null : ''"
        data-testid="greeting"
      >
        <div class="min-h-0 overflow-hidden">
          <div class="flex flex-col gap-1 px-1.5 pb-8">
            <h2 class="font-display text-3xl leading-tight">{{ greeting() }}</h2>
            <p class="text-muted-foreground text-base" data-testid="greeting-project">
              @if (projectName(); as name) {
                <ng-container i18n>What are we doing in {{ name }}?</ng-container>
              } @else {
                <ng-container i18n>What are we doing?</ng-container>
              }
            </p>
          </div>
        </div>
      </div>
      <div
        class="relative z-10 mx-auto flex w-[calc(100%-3rem)] max-w-[760px] shrink-0 flex-col gap-2 pb-2"
      >
        @if (awayFromBottom()) {
          <button
            hlmBtn
            type="button"
            variant="outline"
            size="icon"
            class="bg-card absolute -top-12 left-1/2 z-10 -translate-x-1/2 rounded-full shadow-sm"
            data-testid="scroll-to-bottom"
            aria-label="Scroll to the latest message"
            i18n-aria-label
            (click)="scrollToBottom()"
          >
            <svg
              aria-hidden="true"
              class="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 5v14" />
              <path d="m19 12-7 7-7-7" />
            </svg>
          </button>
        }
        @if (dragging()) {
          <div
            class="border-primary bg-background/90 text-muted-foreground pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-md border-2 border-dashed text-sm"
            data-testid="drop-target"
            i18n
          >
            Drop images to attach
          </div>
        }
        @if (deviceAway(); as away) {
          <app-device-offline-bar
            [device]="deviceName() ?? ''"
            [away]="away"
            [retrying]="retryingDevice()"
            (retry)="onRetryDevice()"
          />
        }
        @if (memoryLost()) {
          <app-memory-lost-bar
            [resolving]="resolvingMemoryLost()"
            [canPrepareHandoff]="!running() && !compacting() && !clearing()"
            (prepareSummaryHandoff)="openHandoff('memoryLost')"
            (startEmptyContext)="onStartEmptyContext()"
          />
        }
        @if (liveDiffOpen() && sessionDiffTurns().length > 0) {
          <app-live-diff-panel
            [turns]="sessionDiffTurns()"
            [selectedTurnId]="liveDiffTurnId()"
            [running]="running()"
            [steeringSupported]="live()?.steeringSupported === true"
            [comments]="attachedDiffComments()"
            [canSendComments]="canSubmit()"
            (closed)="closeLiveDiff()"
            (steer)="focusComposerForSteer()"
            (selectedTurnChange)="onSelectLiveDiffTurn($event)"
            (addComment)="onAddDiffComment($event)"
            (editComment)="onEditDiffComment($event)"
            (removeComment)="onRemoveDiffComment($event)"
            (sendComments)="send()"
          />
        }
        <app-dock
          [permission]="running() ? pendingPermission() : null"
          [plan]="runningPlan()"
          [sessionCwd]="live()?.cwd ?? null"
          (answer)="answer($event)"
        />
        @if (showContextNudge(); as nudge) {
          <div
            class="border-border bg-card/85 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs shadow-xs backdrop-blur-md"
            data-testid="context-nudge"
          >
            <span class="text-muted-foreground tabular-nums" i18n>
              Context is {{ nudge.percent }}% full.
            </span>
            <div class="flex flex-wrap items-center gap-1.5">
              @if (supportsCompaction()) {
                <button
                  hlmBtn
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2.5 text-xs transition-[color,background-color,border-color,transform] duration-150 ease-out active:enabled:scale-[0.97]"
                  data-testid="context-nudge-compact"
                  (click)="onCompact()"
                  i18n
                >
                  Compact
                </button>
              }
              @if (canFork()) {
                <button
                  hlmBtn
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2.5 text-xs transition-[color,background-color,border-color,transform] duration-150 ease-out active:enabled:scale-[0.97]"
                  data-testid="context-nudge-fork"
                  [disabled]="forking()"
                  (click)="forkSession()"
                >
                  @if (forking()) {
                    <span i18n>Forking…</span>
                  } @else {
                    <span i18n>Fork with summary</span>
                  }
                </button>
              }
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground hover:bg-muted/60 inline-flex size-6 items-center justify-center rounded-full transition-[color,background-color,transform] duration-150 ease-out active:scale-[0.97]"
                data-testid="context-nudge-dismiss"
                (click)="dismissContextNudge()"
                aria-label="Dismiss context nudge"
                i18n-aria-label
              >
                ×
              </button>
            </div>
          </div>
        }
        @if (flowModeActive() && !flowChatOpen() && (flowResponseMessage() !== null || running())) {
          <section
            class="bg-card/90 border-border/70 flex flex-col overflow-hidden rounded-2xl border shadow-xs backdrop-blur-md"
            data-testid="flow-response-card"
          >
            <div
              class="flex h-8 shrink-0 items-center justify-between gap-2 px-3 text-xs"
              [class.border-b]="!flowResponseCollapsed()"
              [class.border-border/50]="!flowResponseCollapsed()"
            >
              <button
                type="button"
                class="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 rounded py-0.5 text-left outline-none focus-visible:ring-2"
                (click)="flowResponseCollapsed.set(!flowResponseCollapsed())"
              >
                <span
                  aria-hidden="true"
                  class="size-2 shrink-0 rounded-full"
                  [class.bg-[var(--flow-model)]]="running()"
                  [class.motion-safe:animate-pulse]="running()"
                  [class.bg-[var(--flow-turn)]]="!running()"
                ></span>
                <span class="text-muted-foreground truncate font-medium">
                  @if (running() && flowResponseMessage() === null) {
                    <ng-container i18n>Responding…</ng-container>
                  } @else {
                    <ng-container i18n>Latest response</ng-container>
                  }
                </span>
              </button>
              <div class="flex shrink-0 items-center gap-1">
                <button
                  hlmBtn
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="text-muted-foreground h-6 px-2 text-xs font-normal transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                  data-testid="flow-toggle-chat"
                  (click)="flowChatOpen.set(true)"
                  i18n
                >
                  Chat
                </button>
                <button
                  hlmBtn
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  class="text-muted-foreground size-6 transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                  data-testid="flow-response-collapse"
                  [attr.aria-expanded]="!flowResponseCollapsed()"
                  aria-label="Toggle response"
                  i18n-aria-label
                  (click)="flowResponseCollapsed.set(!flowResponseCollapsed())"
                >
                  <svg
                    aria-hidden="true"
                    class="size-3.5 transition-transform duration-150 ease-[var(--ease-out)] motion-reduce:transition-none"
                    [class.rotate-180]="flowResponseCollapsed()"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              </div>
            </div>
            <div
              class="grid transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none"
              [class]="
                flowResponseCollapsed()
                  ? 'grid-rows-[0fr] opacity-0'
                  : 'grid-rows-[1fr] opacity-100'
              "
              [attr.inert]="flowResponseCollapsed() ? '' : null"
            >
              <div class="min-h-0 overflow-hidden">
                <div
                  class="max-h-44 overflow-y-auto px-3.5 py-2.5 text-[13.5px]"
                  data-testid="flow-response-body"
                >
                  @if (flowResponseMessage(); as msg) {
                    <app-markdown-view
                      [text]="msg.text"
                      [settled]="settled(msg)"
                      [isAllowedLink]="isAllowedExternalUrl"
                      (openLink)="onOpenLink($event)"
                    />
                  } @else {
                    <span class="text-muted-foreground text-xs" i18n>Thinking…</span>
                  }
                </div>
              </div>
            </div>
          </section>
        }
        <form
          class="bg-tray/80 group/composer flex flex-col rounded-[22px] backdrop-blur-md"
          data-testid="composer"
          (submit)="$event.preventDefault(); send()"
          (dragenter)="onDragEnter($event)"
          (dragover)="onDragOver($event)"
          (dragleave)="onDragLeave()"
          (drop)="onDrop($event)"
        >
          @if (
            worktreeMissing() &&
            projectId() !== null &&
            (!projectFolderMissing() || replacementAvailable())
          ) {
            <div
              class="text-muted-foreground flex min-h-9 flex-wrap items-center justify-between gap-2 py-1.5 ps-3.5 pe-2 text-xs"
              data-testid="missing-worktree-recovery"
              role="status"
            >
              <p i18n>
                This Session’s Worktree is missing. Start a new Session on another checkout to
                continue.
              </p>
              <button
                hlmBtn
                type="button"
                variant="outline"
                size="xs"
                (click)="startReplacementSession()"
                i18n
              >
                New Session
              </button>
            </div>
          } @else {
            <app-agent-bar
              [live]="live()"
              [folderMissing]="folderMissing()"
              [loggingIn]="loggingIn()"
              (retry)="onRetryAgent()"
              (openLog)="onOpenAgentLog()"
              (login)="onLoginAgent()"
              (cancelLogin)="onCancelLogin()"
              (installed)="onRetryAgent()"
              (locate)="onLocateProject()"
            />
          }
          <div
            class="bg-card/85 border-border relative flex flex-col gap-2 rounded-[20px] border p-3 shadow-sm backdrop-blur-md"
            data-testid="composer-card"
          >
            @if (beamActive()) {
              <div
                aria-hidden="true"
                data-testid="composer-border-beam"
                [attr.data-beam-state]="beamAttention() ? 'attention' : 'working'"
                class="composer-border-beam pointer-events-none absolute -inset-px z-10 rounded-[20px]"
              ></div>
            }
            @if (flowModeActive() && queue().length > 0) {
              <div
                class="border-border/60 -mx-3 -mt-3 mb-1 flex flex-col gap-1 border-b px-3 pt-2.5 pb-2"
                data-testid="queue"
              >
                <div class="flex items-center justify-between gap-2 px-1 pb-0.5 text-xs">
                  <div class="flex items-baseline gap-1.5">
                    <span
                      class="text-foreground font-medium tabular-nums"
                      data-testid="queue-count"
                      i18n
                    >
                      {{ queue().length }} queued
                    </span>
                    <span class="text-muted-foreground" i18n>sends after this turn</span>
                  </div>
                  <button
                    type="button"
                    class="text-muted-foreground hover:text-foreground cursor-pointer text-xs transition-colors"
                    data-testid="clear-queue"
                    (click)="clearQueued()"
                    i18n
                  >
                    Clear
                  </button>
                </div>
                <div class="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
                  @for (item of queue(); track item.id; let i = $index) {
                    <div
                      class="group/queue-item hover:bg-muted/60 flex flex-col gap-1 rounded-lg px-1.5 py-1.5 text-sm transition-colors"
                      [class.bg-muted/60]="editingQueued() === item.id"
                      [class.ring-1]="dragOverQueueId() === item.id"
                      [class.ring-primary/50]="dragOverQueueId() === item.id"
                      [class.opacity-50]="draggedQueueId() === item.id"
                      data-testid="queued-message"
                      [attr.data-queue-id]="item.id"
                      [attr.draggable]="queue().length > 1 && editingQueued() !== item.id"
                      (dragstart)="onQueueDragStart($event, item.id)"
                      (dragover)="onQueueDragOver($event, item.id)"
                      (dragleave)="onQueueDragLeave(item.id)"
                      (drop)="onQueueDrop($event, item.id)"
                      (dragend)="onQueueDragEnd()"
                    >
                      <div class="flex min-w-0 items-center gap-1.5">
                        @if (queue().length > 1) {
                          <svg
                            aria-hidden="true"
                            class="text-muted-foreground/50 size-3.5 shrink-0 cursor-grab opacity-0 transition-opacity group-hover/queue-item:opacity-100"
                            viewBox="0 0 24 24"
                            fill="currentColor"
                          >
                            <circle cx="9" cy="6" r="1.5" />
                            <circle cx="15" cy="6" r="1.5" />
                            <circle cx="9" cy="12" r="1.5" />
                            <circle cx="15" cy="12" r="1.5" />
                            <circle cx="9" cy="18" r="1.5" />
                            <circle cx="15" cy="18" r="1.5" />
                          </svg>
                        }
                        @if (editingQueued() === item.id) {
                          <input
                            hlmInput
                            data-testid="queue-edit-input"
                            class="h-7 flex-1 text-sm"
                            [value]="queuedText(item)"
                            (keydown.enter)="
                              $event.preventDefault();
                              commitQueuedEdit(item, $any($event.target).value)
                            "
                            (keydown.escape)="editingQueued.set(null)"
                            (blur)="commitQueuedEdit(item, $any($event.target).value)"
                          />
                        } @else {
                          <span
                            class="text-foreground min-w-0 flex-1 truncate text-sm"
                            [title]="queuedText(item)"
                            >{{ queuedText(item) }}</span
                          >
                        }
                        <div class="flex shrink-0 items-center gap-0.5">
                          @if (editingQueued() !== item.id && running()) {
                            <button
                              type="button"
                              class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md opacity-0 transition-[opacity,color,transform] duration-150 ease-out active:scale-[0.97] group-focus-within/queue-item:opacity-100 group-hover/queue-item:opacity-100 disabled:pointer-events-none disabled:opacity-30 motion-reduce:transition-none motion-reduce:active:scale-100"
                              data-testid="queue-steer"
                              [disabled]="sending()"
                              (click)="promoteQueuedToSteer(item)"
                              aria-label="Steer now"
                              i18n-aria-label
                              title="Cancel running Turn and send now"
                              i18n-title
                            >
                              <svg
                                aria-hidden="true"
                                class="size-3.5"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                              >
                                <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
                              </svg>
                            </button>
                          }
                          @if (editingQueued() !== item.id) {
                            <button
                              type="button"
                              class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md opacity-0 transition-opacity group-focus-within/queue-item:opacity-100 group-hover/queue-item:opacity-100"
                              data-testid="queue-edit"
                              (click)="editingQueued.set(item.id)"
                              aria-label="Edit"
                              i18n-aria-label
                            >
                              <svg
                                aria-hidden="true"
                                class="size-3.5"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="2"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                              >
                                <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                              </svg>
                            </button>
                          }
                          <button
                            type="button"
                            class="bg-muted/80 hover:bg-muted text-foreground inline-flex size-6 items-center justify-center rounded-md opacity-0 transition-opacity group-focus-within/queue-item:opacity-100 group-hover/queue-item:opacity-100 disabled:pointer-events-none disabled:opacity-30"
                            data-testid="queue-up"
                            [disabled]="i === 0"
                            (click)="moveQueued(item.id, -1)"
                            aria-label="Move up"
                            i18n-aria-label
                          >
                            <svg
                              aria-hidden="true"
                              class="size-3.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <path d="M12 19V5" />
                              <path d="m5 12 7-7 7 7" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            class="bg-muted/80 hover:bg-muted text-foreground inline-flex size-6 items-center justify-center rounded-md opacity-0 transition-[opacity,background-color,transform] duration-150 ease-out active:scale-[0.97] group-focus-within/queue-item:opacity-100 group-hover/queue-item:opacity-100 disabled:pointer-events-none disabled:opacity-30 motion-reduce:transition-none motion-reduce:active:scale-100"
                            data-testid="queue-down"
                            [disabled]="i === queue().length - 1"
                            (click)="moveQueued(item.id, 1)"
                            aria-label="Move down"
                            i18n-aria-label
                          >
                            <svg
                              aria-hidden="true"
                              class="size-3.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <path d="M12 5v14" />
                              <path d="m19 12-7 7-7-7" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            class="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md transition-colors"
                            data-testid="queue-remove"
                            (click)="removeQueued(item.id)"
                            aria-label="Remove"
                            i18n-aria-label
                          >
                            <svg
                              aria-hidden="true"
                              class="size-3.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            >
                              <path d="M18 6 6 18" />
                              <path d="m6 6 12 12" />
                            </svg>
                          </button>
                        </div>
                      </div>
                      @if (queuedImages(item).length > 0) {
                        <app-image-strip [images]="queuedImages(item)" />
                      }
                      @if (queuedIssues(item).length > 0) {
                        <div class="flex flex-wrap gap-1.5 ps-1" data-testid="queue-issue-pills">
                          @for (part of queuedIssues(item); track $index) {
                            <button
                              type="button"
                              class="bg-background/80 hover:bg-background border-border/70 text-foreground inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-xs"
                              data-testid="queue-issue-pill"
                              [title]="part.state"
                              (click)="openIssuePart(part)"
                            >
                              <span class="truncate">{{ issuePartLabel(part) }}</span>
                            </button>
                          }
                        </div>
                      }
                      @if (queuedPullRequests(item).length > 0) {
                        <div class="flex flex-wrap gap-1.5 ps-1" data-testid="queue-pr-pills">
                          @for (part of queuedPullRequests(item); track $index) {
                            <button
                              type="button"
                              class="bg-background/80 hover:bg-background border-border/70 text-foreground inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs transition-colors"
                              data-testid="queue-pr-pill"
                              [title]="prAttachmentTooltip(part)"
                              (click)="openPrPart(part)"
                            >
                              <span class="truncate">{{ prAttachmentLabel(part) }}</span>
                            </button>
                          }
                        </div>
                      }
                      @if (queuedQuotes(item).length > 0) {
                        <div class="flex w-full flex-col gap-1 ps-1" data-testid="queue-quotes">
                          @for (quote of queuedQuotes(item); track $index) {
                            <blockquote
                              class="border-foreground/25 bg-background/50 text-muted-foreground rounded-r-md border-s-2 px-2 py-1 text-left text-xs break-words whitespace-pre-wrap"
                              data-testid="queue-quote"
                            >
                              {{ quote.text }}
                            </blockquote>
                          }
                        </div>
                      }
                    </div>
                  }
                </div>
              </div>
            }
            @if (images().length > 0) {
              <app-image-strip
                [images]="images()"
                [removable]="true"
                [class.ring-2]="imagesBlocked()"
                [class.ring-destructive]="imagesBlocked()"
                [class.rounded-md]="imagesBlocked()"
                (remove)="removeImage($event)"
                data-testid="composer-images"
              />
            }
            @if (imagesBlocked()) {
              <p class="text-destructive text-xs" data-testid="images-blocked" i18n>
                {{ agentName() }} can't take images. Remove them to send.
              </p>
            }
            @if (imageLimitsSummary() !== null || referenceLimitsSummary() !== null) {
              <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                @if (imageLimitsSummary(); as summary) {
                  <p
                    class="text-xs tabular-nums transition-colors duration-150 ease-out"
                    [class.text-muted-foreground]="!summary.atCap"
                    [class.text-[var(--attention)]]="summary.atCap"
                    data-testid="composer-image-limits"
                  >
                    {{ summary.label }}
                  </p>
                }
                @if (referenceLimitsSummary(); as summary) {
                  <p
                    class="text-xs tabular-nums transition-colors duration-150 ease-out"
                    [class.text-muted-foreground]="!summary.atCap"
                    [class.text-[var(--attention)]]="summary.atCap"
                    data-testid="composer-reference-limits"
                  >
                    {{ summary.label }}
                  </p>
                }
              </div>
            }
            @if (attachedPullRequests().length > 0) {
              <div class="flex flex-wrap gap-1.5" data-testid="composer-pr-pills">
                @for (att of attachedPullRequests(); track prAttachmentKey(att)) {
                  <span
                    class="bg-muted border-border/70 inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 ps-2.5 pe-1 text-xs"
                    data-testid="composer-pr-pill"
                    [title]="prAttachmentTooltip(att)"
                  >
                    <span class="truncate">
                      @if (att.kind === 'pullRequest') {
                        PR <span class="font-mono">#{{ att.ref.number }}</span> · {{ att.title }}
                      } @else {
                        {{ prAttachmentLabel(att) }}
                      }
                    </span>
                    <button
                      type="button"
                      class="text-muted-foreground hover:text-foreground inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                      data-testid="composer-pr-pill-remove"
                      (click)="removeAttachedPr(att)"
                      aria-label="Remove Pull request attachment"
                      i18n-aria-label
                    >
                      ×
                    </button>
                  </span>
                }
              </div>
            }
            @if (attachedIssues().length > 0) {
              <div class="flex flex-wrap gap-1.5">
                @for (issue of attachedIssues(); track issue.key) {
                  <span
                    class="bg-muted border-border/70 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
                    data-testid="composer-issue-pill"
                  >
                    <span
                      >Issue <span class="font-mono">#{{ issue.key }}</span> ·
                      {{ issue.title }}</span
                    >
                    <button
                      type="button"
                      aria-label="Remove Issue attachment"
                      (click)="removeIssue(issue.key)"
                    >
                      ×
                    </button>
                  </span>
                }
              </div>
            }
            @if (attachedContexts().length > 0) {
              <div class="flex flex-wrap gap-1.5" data-testid="composer-context-pills">
                @for (att of attachedContexts(); track contextAttachmentKey(att)) {
                  <span
                    class="bg-muted border-border/70 inline-flex max-w-[16rem] min-w-0 items-center gap-1 rounded-full border py-0.5 ps-2.5 pe-1 text-xs"
                    data-testid="composer-context-pill"
                    [title]="contextAttachmentTooltip(att)"
                  >
                    <span class="min-w-0 truncate">{{ contextAttachmentLabel(att) }}</span>
                    <button
                      type="button"
                      class="text-muted-foreground hover:text-foreground inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-[color,transform] duration-150 ease-out active:scale-[0.95]"
                      data-testid="composer-context-pill-remove"
                      (click)="removeAttachedContext(att)"
                      aria-label="Remove context attachment"
                      i18n-aria-label
                    >
                      ×
                    </button>
                  </span>
                }
              </div>
            }
            @if (attachedQuotes().length > 0) {
              <div class="flex flex-col gap-1.5" data-testid="composer-quotes">
                @for (quote of attachedQuotes(); track quoteKey(quote)) {
                  <div
                    class="bg-muted/70 border-border/70 border-s-primary/60 flex items-start gap-2 rounded-lg border border-s-2 py-1.5 ps-2.5 pe-1.5 text-xs"
                    data-testid="composer-quote-chip"
                  >
                    <button
                      type="button"
                      class="text-muted-foreground hover:text-foreground focus-visible:ring-ring min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2"
                      data-testid="composer-quote-toggle"
                      [attr.aria-expanded]="isQuoteExpanded(quote)"
                      (click)="toggleQuoteExpanded(quote)"
                    >
                      <span
                        class="block break-words whitespace-pre-wrap"
                        [class.line-clamp-2]="!isQuoteExpanded(quote)"
                        [class.max-h-40]="isQuoteExpanded(quote)"
                        [class.overflow-y-auto]="isQuoteExpanded(quote)"
                        >{{ quote.text }}</span
                      >
                    </button>
                    <button
                      type="button"
                      class="text-muted-foreground hover:text-foreground inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                      data-testid="composer-quote-remove"
                      (click)="removeQuote(quote)"
                      aria-label="Remove quote"
                      i18n-aria-label
                    >
                      ×
                    </button>
                  </div>
                }
              </div>
            }
            @if (attachedDiffComments().length > 0) {
              <div class="flex flex-col gap-1.5" data-testid="composer-diff-comments">
                <div class="flex items-center justify-between gap-2 px-0.5 text-xs">
                  <span
                    class="text-muted-foreground font-medium tabular-nums"
                    data-testid="composer-diff-comments-count"
                    i18n
                  >
                    {attachedDiffComments().length, plural,
                      =1 {1 diff comment}
                      other {{{ attachedDiffComments().length }} diff comments}
                    }
                  </span>
                  @if (attachedDiffComments().length > 1) {
                    <button
                      type="button"
                      class="text-muted-foreground hover:text-foreground cursor-pointer text-xs transition-colors"
                      data-testid="composer-diff-comments-clear"
                      (click)="clearDiffComments()"
                      i18n
                    >
                      Clear
                    </button>
                  }
                </div>
                <div class="flex max-h-44 flex-col gap-1.5 overflow-y-auto">
                  @for (comment of attachedDiffComments(); track comment.id) {
                    <div
                      class="bg-muted/70 border-border/70 border-s-primary/60 flex items-start gap-2 rounded-lg border border-s-2 py-1.5 ps-2.5 pe-1.5 text-xs"
                      data-testid="composer-diff-comment-chip"
                    >
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground focus-visible:ring-ring min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2"
                        data-testid="composer-diff-comment-toggle"
                        [attr.aria-expanded]="isDiffCommentExpanded(comment.id)"
                        (click)="toggleDiffCommentExpanded(comment.id)"
                      >
                        <span
                          class="block truncate font-mono text-[11px] tabular-nums"
                          [title]="comment.path"
                        >
                          {{ comment.path }} ·
                          {{
                            formatDiffLineLocation(comment.side, comment.startLine, comment.endLine)
                          }}
                        </span>
                        <span
                          class="text-foreground mt-0.5 block wrap-anywhere whitespace-pre-wrap font-sans text-xs"
                          [class.line-clamp-2]="!isDiffCommentExpanded(comment.id)"
                          >{{ comment.body }}</span
                        >
                        @if (isDiffCommentExpanded(comment.id) && comment.snippet !== '') {
                          <pre
                            class="bg-background/80 border-border/60 text-muted-foreground mt-1.5 max-h-32 overflow-auto rounded border px-2 py-1 font-mono text-[11px] whitespace-pre"
                            >{{ comment.snippet }}</pre>
                        }
                      </button>
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                        data-testid="composer-diff-comment-remove"
                        (click)="onRemoveDiffComment(comment.id)"
                        aria-label="Remove diff comment"
                        i18n-aria-label
                      >
                        ×
                      </button>
                    </div>
                  }
                </div>
              </div>
            }
            @if (attachedPastes().length > 0) {
              <div class="flex flex-col gap-1.5" data-testid="composer-pastes">
                @for (paste of attachedPastes(); track paste.id) {
                  <div
                    class="bg-muted/70 border-border/70 flex items-start gap-2 rounded-lg border py-1.5 ps-2.5 pe-1.5 text-xs"
                    data-testid="composer-paste-chip"
                  >
                    <button
                      type="button"
                      class="text-muted-foreground hover:text-foreground focus-visible:ring-ring min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2"
                      data-testid="composer-paste-toggle"
                      [attr.aria-expanded]="isPasteExpanded(paste.id)"
                      (click)="togglePasteExpanded(paste.id)"
                    >
                      <span class="font-medium tabular-nums">
                        <ng-container i18n>Pasted text</ng-container> ·
                        <ng-container i18n>{paste.lines, plural,
                          =1 {1 line}
                          other {{{ paste.lines }} lines}
                        }</ng-container>
                        ·
                        <ng-container i18n>{paste.chars, plural,
                          =1 {1 char}
                          other {{{ paste.chars }} chars}
                        }</ng-container>
                      </span>
                      @if (isPasteExpanded(paste.id)) {
                        <pre
                          class="text-foreground/90 mt-1 max-h-40 overflow-y-auto font-mono text-xs whitespace-pre-wrap"
                          >{{ paste.text }}</pre>
                      }
                    </button>
                    <button
                      type="button"
                      class="text-muted-foreground hover:text-foreground inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                      data-testid="composer-paste-remove"
                      (click)="removePaste(paste.id)"
                      aria-label="Remove pasted text"
                      i18n-aria-label
                    >
                      ×
                    </button>
                  </div>
                }
              </div>
            }
            <div class="relative">
              <div class="relative">
                @if (hasCommandHighlight()) {
                  <div
                    #composerBackdrop
                    aria-hidden="true"
                    data-testid="composer-backdrop"
                    class="pointer-events-none absolute inset-0 overflow-hidden px-1 py-0.5 text-[14.5px] leading-relaxed break-words whitespace-pre-wrap select-none md:text-xs/relaxed"
                  >
                    @for (seg of composerSegments(); track $index) {
                      @if (seg.isCommand) {
                        <span
                          class="text-working bg-working/15 rounded-[3px]"
                          data-testid="composer-command-token"
                          >{{ seg.text }}</span
                        >
                      } @else {
                        {{ seg.text }}
                      }
                    }
                    @if (
                      draft().endsWith(
                        '
'
                      )
                    ) {
                      &#8203;
                    }
                  </div>
                }
                <textarea
                  #composerInput
                  hlmTextarea
                  [class]="composerTextareaClass()"
                  data-testid="composer-input"
                  [disabled]="deviceAway() !== null"
                  [readOnly]="pendingWorktreeSend() !== null"
                  [placeholder]="composerPlaceholder()"
                  aria-label="Message"
                  i18n-aria-label
                  [value]="draft()"
                  (input)="onInput(composerInput.value)"
                  (click)="syncCaret()"
                  (keyup)="onKeyup($event)"
                  (scroll)="syncComposerBackdropScroll()"
                  (keydown)="onKeydown($event)"
                  (paste)="onPaste($event)"
                ></textarea>
              </div>

              @if (commandsOpen()) {
                <app-composer-picker
                  [placement]="commandsPlacement()"
                  [selectedIndex]="orderedCommands().length > 0 ? selectedCommand() : -1"
                  label="Commands"
                  i18n-label
                  data-testid="commands-list"
                >
                  @for (group of commandGroups(); track group.key) {
                    <div role="group" [attr.aria-label]="group.label">
                      <div class="text-muted-foreground px-2.5 py-1 text-xs">{{ group.label }}</div>
                      @for (item of group.entries; track item.command.id) {
                        <button
                          type="button"
                          role="option"
                          class="hover:bg-accent/50 flex w-full flex-col items-start rounded-sm px-2.5 py-1.5 text-left text-xs"
                          [class.bg-accent]="item.index === selectedCommand()"
                          [attr.aria-selected]="item.index === selectedCommand()"
                          [attr.data-command-index]="item.index"
                          [attr.data-testid]="'command-' + item.command.id"
                          [title]="item.command.kind === 'skill' ? skillLabel : commandLabel"
                          (mousedown)="$event.preventDefault()"
                          (click)="pickCommand(item.command)"
                        >
                          <span class="flex w-full items-center justify-between gap-2">
                            <span class="truncate font-mono text-xs">{{
                              item.command.invocation
                            }}</span>
                            @if (item.command.hint; as hint) {
                              <span class="text-muted-foreground shrink-0 font-mono text-xs">{{
                                hint
                              }}</span>
                            }
                          </span>
                          @if (item.command.description; as description) {
                            <span class="text-muted-foreground">{{ description }}</span>
                          }
                        </button>
                      }
                    </div>
                  } @empty {
                    @if (commandFilter() !== '') {
                      <p class="text-muted-foreground px-2.5 py-2 text-xs" i18n>
                        No commands match.
                      </p>
                    }
                  }
                  @if (commandStatus(); as status) {
                    <p
                      picker-status
                      class="text-muted-foreground border-border border-t px-2.5 py-1.5 text-xs"
                      data-testid="commands-status"
                    >
                      {{ status }}
                    </p>
                  }
                </app-composer-picker>
              }
              @if (issueMentionOpen()) {
                <app-composer-picker
                  [placement]="commandsPlacement()"
                  [selectedIndex]="issueMentionResults().length > 0 ? selectedIssueMention() : -1"
                  label="Issues"
                  i18n-label
                  data-testid="composer-issue-popover"
                >
                  @if (wrongKindPr(); as number) {
                    <p class="text-muted-foreground px-2 text-xs">PR #{{ number }} exists: use @</p>
                  }
                  @if (
                    issueState()?.status === 'unbound' || issueState()?.status === 'scope-missing'
                  ) {
                    <button
                      type="button"
                      class="underline p-2 text-xs"
                      (mousedown)="$event.preventDefault(); configureIssues()"
                    >
                      Configure tracker
                    </button>
                  } @else if (issueState()?.status === 'disconnected') {
                    <button
                      type="button"
                      class="underline p-2 text-xs"
                      (mousedown)="
                        $event.preventDefault(); issueNavigation.openSettings.update(increment)
                      "
                    >
                      Open Settings
                    </button>
                  } @else {
                    @for (issue of issueMentionResults(); track issue.key; let i = $index) {
                      <button
                        type="button"
                        role="option"
                        [attr.aria-selected]="selectedIssueMention() === i"
                        class="hover:bg-accent flex w-full gap-2 rounded-sm px-2.5 py-1.5 text-left text-xs"
                        [class.bg-accent]="selectedIssueMention() === i"
                        (mousedown)="$event.preventDefault()"
                        (click)="pickIssue(issue)"
                      >
                        <span class="font-mono">#{{ issue.key }}</span
                        ><span>{{ issue.title }}</span>
                      </button>
                    } @empty {
                      <p class="text-muted-foreground px-2.5 py-2 text-xs">No matching Issues.</p>
                    }
                  }
                </app-composer-picker>
              }
              @if (prMentionOpen()) {
                <app-composer-picker
                  [placement]="commandsPlacement()"
                  [selectedIndex]="unifiedAtItems().length > 0 ? selectedPrMention() : -1"
                  label="Context references"
                  i18n-label
                  data-testid="composer-pr-popover"
                >
                  <div
                    picker-header
                    class="border-border/60 flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5"
                    data-testid="at-picker-categories"
                  >
                    @for (cat of atPickerCategories; track cat.id) {
                      @let catCount = atPickerCounts()[cat.id];
                      <button
                        type="button"
                        class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs transition-[color,background-color,transform] duration-150 ease-out active:scale-[0.97]"
                        [attr.data-testid]="'at-picker-category-' + cat.id"
                        [class]="
                          atPickerCategory() === cat.id
                            ? 'bg-accent text-accent-foreground font-medium'
                            : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                        "
                        (mousedown)="$event.preventDefault()"
                        (click)="setAtPickerCategory(cat.id)"
                      >
                        <span>{{ cat.label }}</span>
                        @if (catCount > 0) {
                          <span class="text-muted-foreground/80 text-[11px] tabular-nums">{{
                            catCount
                          }}</span>
                        }
                      </button>
                    }
                  </div>
                  @if (wrongKindIssue(); as number) {
                    <p class="text-muted-foreground px-2 text-xs">
                      Issue {{ number }} exists: use !
                    </p>
                  }
                  @for (item of unifiedAtItems(); track item.key; let i = $index) {
                    @switch (item.kind) {
                      @case ('pullRequest') {
                        <button
                          type="button"
                          role="option"
                          [attr.aria-selected]="selectedPrMention() === i"
                          [attr.data-pr-index]="i"
                          [attr.data-testid]="'pr-mention-option-' + item.pr.ref.number"
                          class="flex min-h-7 w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left text-xs outline-none"
                          [class]="
                            selectedPrMention() === i
                              ? 'bg-accent text-accent-foreground'
                              : 'hover:bg-accent/50'
                          "
                          (mousedown)="$event.preventDefault()"
                          (click)="pickUnifiedAtItem(item)"
                        >
                          <span class="flex min-w-0 items-center gap-2">
                            <span
                              class="text-muted-foreground shrink-0 font-mono text-xs tabular-nums"
                            >
                              #{{ item.pr.ref.number }}
                            </span>
                            <span class="truncate font-medium">{{ item.pr.title }}</span>
                          </span>
                          <span
                            class="text-muted-foreground max-w-[40%] shrink-0 truncate font-mono text-xs"
                          >
                            {{ item.pr.headRef }} · @{{ item.pr.author.login }}
                          </span>
                        </button>
                      }
                      @case ('session') {
                        <button
                          type="button"
                          role="option"
                          [attr.aria-selected]="selectedPrMention() === i"
                          [attr.data-testid]="'session-mention-option-' + item.session.sessionId"
                          class="flex min-h-7 w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left text-xs outline-none"
                          [class]="
                            selectedPrMention() === i
                              ? 'bg-accent text-accent-foreground'
                              : 'hover:bg-accent/50'
                          "
                          (mousedown)="$event.preventDefault()"
                          (click)="pickUnifiedAtItem(item)"
                        >
                          <span class="flex min-w-0 items-center gap-2">
                            <span class="text-muted-foreground shrink-0 text-xs" i18n>Session</span>
                            <span class="truncate font-medium">{{ item.session.title }}</span>
                          </span>
                          <span class="flex shrink-0 items-center gap-1.5">
                            @if (item.session.crossProject) {
                              <span
                                class="bg-muted text-muted-foreground max-w-[8rem] truncate rounded px-1.5 py-0.5 text-[11px]"
                                data-testid="session-mention-project-badge"
                              >
                                {{ item.session.projectName }}
                              </span>
                            }
                          </span>
                        </button>
                      }
                      @case ('git') {
                        <button
                          type="button"
                          role="option"
                          [attr.aria-selected]="selectedPrMention() === i"
                          [attr.data-testid]="
                            item.git.kind === 'branchDiff'
                              ? 'git-diff-mention-option'
                              : 'git-commit-mention-option-' + item.git.shortSha
                          "
                          class="flex min-h-7 w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left text-xs outline-none"
                          [class]="
                            selectedPrMention() === i
                              ? 'bg-accent text-accent-foreground'
                              : 'hover:bg-accent/50'
                          "
                          (mousedown)="$event.preventDefault()"
                          (click)="pickUnifiedAtItem(item)"
                        >
                          @if (item.git.kind === 'branchDiff') {
                            <span class="flex min-w-0 items-center gap-2">
                              <span class="text-muted-foreground shrink-0 font-mono text-xs"
                                >Diff</span
                              >
                              <span class="truncate font-medium">{{ item.git.branch }}</span>
                            </span>
                            @if (item.git.baseRef) {
                              <span class="text-muted-foreground shrink-0 font-mono text-xs">
                                vs {{ item.git.baseRef }}
                              </span>
                            }
                          } @else {
                            <span class="flex min-w-0 items-center gap-2">
                              <span class="text-muted-foreground shrink-0 font-mono text-xs">
                                {{ item.git.shortSha }}
                              </span>
                              <span class="truncate font-medium">{{ item.git.subject }}</span>
                            </span>
                            <span
                              class="text-muted-foreground max-w-[30%] shrink-0 truncate text-xs"
                            >
                              {{ item.git.authorName }}
                            </span>
                          }
                        </button>
                      }
                      @case ('terminal') {
                        <button
                          type="button"
                          role="option"
                          [attr.aria-selected]="selectedPrMention() === i"
                          [attr.data-testid]="'terminal-mention-option-' + item.terminal.terminalId"
                          class="flex min-h-7 w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left text-xs outline-none"
                          [class]="
                            selectedPrMention() === i
                              ? 'bg-accent text-accent-foreground'
                              : 'hover:bg-accent/50'
                          "
                          (mousedown)="$event.preventDefault()"
                          (click)="pickUnifiedAtItem(item)"
                        >
                          <span class="flex min-w-0 items-center gap-2">
                            <span class="text-muted-foreground shrink-0 text-xs" i18n
                              >Terminal</span
                            >
                            <span class="truncate font-medium">{{ item.terminal.title }}</span>
                          </span>
                          <span class="text-muted-foreground shrink-0 text-xs">
                            {{ item.terminal.running ? 'running' : 'exited' }}
                          </span>
                        </button>
                      }
                    }
                  } @empty {
                    <p class="text-muted-foreground px-2.5 py-2 text-xs" i18n>
                      @if (prLookupLoading() || contextCandidatesLoading()) {
                        Loading references…
                      } @else {
                        No matching references.
                      }
                    </p>
                  }
                </app-composer-picker>
              }
              @if (fileMentionOpen()) {
                <app-composer-picker
                  [placement]="commandsPlacement()"
                  [selectedIndex]="fileMentionResults().length > 0 ? selectedFileMention() : -1"
                  label="Files"
                  i18n-label
                  data-testid="composer-file-popover"
                >
                  @for (filePath of fileMentionResults(); track filePath; let i = $index) {
                    <button
                      type="button"
                      role="option"
                      [attr.aria-selected]="selectedFileMention() === i"
                      [attr.data-file-index]="i"
                      [attr.data-file-path]="filePath"
                      data-testid="file-mention-option"
                      class="flex w-full items-center rounded-sm px-2.5 py-1.5 text-left outline-none"
                      [class]="
                        selectedFileMention() === i
                          ? 'bg-accent text-accent-foreground'
                          : 'hover:bg-accent/50'
                      "
                      (mousedown)="$event.preventDefault()"
                      (click)="pickFileMention(filePath)"
                    >
                      <span class="truncate font-mono text-xs">{{ filePath }}</span>
                    </button>
                  } @empty {
                    <p class="text-muted-foreground px-2.5 py-2 text-xs" i18n>
                      @if (fileMentionLoading()) {
                        Searching files…
                      } @else {
                        No matching files.
                      }
                    </p>
                  }
                </app-composer-picker>
              }
            </div>
            @if (workerHint(); as hint) {
              <p class="text-muted-foreground ps-1 text-xs" data-testid="worker-hint">{{ hint }}</p>
            }
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                [hlmTooltip]="attachTooltip() ?? ''"
                [tooltipDisabled]="attachTooltip() === null"
              >
                <button
                  hlmBtn
                  type="button"
                  variant="outline"
                  size="icon"
                  class="rounded-full"
                  data-testid="attach"
                  [disabled]="attachDisabled()"
                  (click)="fileInput.click()"
                  aria-label="Attach image"
                  i18n-aria-label
                >
                  <svg
                    aria-hidden="true"
                    class="size-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                  >
                    <path
                      d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
                    />
                  </svg>
                </button>
              </span>
              <input
                #fileInput
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                multiple
                class="sr-only"
                data-testid="attach-input"
                (change)="onAttachChange($event)"
              />
              <div [class]="pickersClass()" data-testid="composer-pickers">
                <button
                  type="button"
                  data-testid="permission-mode"
                  class="hover:bg-accent focus-visible:ring-ring border-input flex h-8 items-center gap-1.5 rounded-full border ps-2.5 pe-3 text-xs outline-none focus-visible:ring-2"
                  aria-haspopup="menu"
                  [attr.aria-label]="permissionLabel()"
                  [hlmTooltip]="permissionModeTip"
                  [side]="fresh() ? 'bottom' : 'top'"
                  align="start"
                  [hlmDropdownMenuTrigger]="modeMenu"
                >
                  <svg
                    class="size-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path
                      d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"
                    />
                  </svg>
                  @if (permissionMode() === 'ask') {
                    <span i18n>Ask</span>
                  } @else {
                    <span i18n>Auto</span>
                  }
                </button>
              </div>
              <div [class]="pickersClass()" data-testid="composer-pickers">
                <app-model-palette
                  [activeAgentId]="activeAgentId()"
                  [agentName]="agentName()"
                  [menuAgents]="menuAgents()"
                  [canSwitchAgent]="canSwitchAgent()"
                  [isDraft]="isDraft()"
                  [modelsSupported]="modelsSupported()"
                  [effortSupported]="effortSupported()"
                  [modelChangePreservesContext]="modelChangePreservesContext()"
                  [modelsLimitation]="modelsLimitation()"
                  [model]="model()"
                  [effort]="effort()"
                  [controlsDisabled]="controlsDisabled()"
                  [pickerLabel]="pickerLabel()"
                  [preferUpward]="!fresh()"
                  (agentSelect)="setAgent($event)"
                  (modelSelect)="setModel($event)"
                  (effortSelect)="setEffort($event)"
                />
                @if (controlsLoading()) {
                  <span class="text-muted-foreground text-xs" data-testid="controls-loading" i18n>
                    Starting the Agent…
                  </span>
                }
              </div>
              <div class="flex-1"></div>
              <div class="contents">
                @if (running()) {
                  <app-send-mode-chip
                    [mode]="effectiveSendMode()"
                    (modeChange)="sendMode.set($event)"
                  />
                }
                @if (attachmentBudget(); as budget) {
                  <span
                    class="px-1.5 text-xs tabular-nums"
                    [class.text-muted-foreground]="!budget.nearCap"
                    [class.text-[var(--attention)]]="budget.nearCap"
                    data-testid="attachment-budget"
                    >{{ budget.label }}</span
                  >
                }
                <app-context-ring
                  [usage]="contextUsage()"
                  [agentName]="agentName()"
                  [agentId]="activeAgent()"
                  [modelId]="model()?.value"
                  [deviceId]="owningDeviceId()"
                  [sessionUsage]="sessionUsageSummary()"
                />
                @if (running() || compacting()) {
                  @if (stopAgentReady()) {
                    <button
                      hlmBtn
                      type="button"
                      variant="destructive"
                      size="icon"
                      class="rounded-full transition-[transform,background-color,color,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                      data-testid="stop-agent"
                      aria-label="Force stop Agent"
                      i18n-aria-label
                      [hlmTooltip]="stopAgentTip"
                      [disabled]="stoppingAgent()"
                      (click)="onStopAgentClick()"
                    >
                      <svg
                        aria-hidden="true"
                        class="size-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <path d="m15 9-6 6" />
                        <path d="m9 9 6 6" />
                        <path d="M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86z" />
                      </svg>
                    </button>
                  } @else if (stopAgentWaiting()) {
                    <button
                      hlmBtn
                      type="button"
                      variant="outline"
                      size="icon"
                      class="rounded-full"
                      data-testid="stop-waiting"
                      aria-label="Stopping turn…"
                      i18n-aria-label
                      [hlmTooltip]="stopWaitingTip"
                      disabled
                    >
                      <svg
                        aria-hidden="true"
                        class="size-4 motion-safe:animate-spin"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                      >
                        <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                      </svg>
                    </button>
                  } @else {
                    <button
                      hlmBtn
                      type="button"
                      variant="outline"
                      size="icon"
                      class="rounded-full transition-[transform,background-color,color,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                      data-testid="stop"
                      aria-label="Stop turn"
                      i18n-aria-label
                      [hlmTooltip]="stopTip"
                      (click)="stop()"
                    >
                      <svg
                        aria-hidden="true"
                        class="size-3.5"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                      >
                        <rect x="6" y="6" width="12" height="12" rx="2.5" />
                      </svg>
                    </button>
                  }
                }
                <button
                  hlmBtn
                  type="submit"
                  size="icon"
                  class="rounded-full"
                  data-testid="send"
                  aria-label="Send"
                  i18n-aria-label
                  [disabled]="!canSubmit()"
                >
                  <svg
                    aria-hidden="true"
                    class="size-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M12 19V5" />
                    <path d="m5 12 7-7 7 7" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
          <app-composer-status
            [sessionId]="sessionId()"
            [running]="running()"
            [preferUpward]="!fresh()"
            (openChanges)="openChanges()"
            (recover)="recoverWorktree($event)"
          />
        </form>
      </div>
    }

    <ng-template #permissionModeTip>
      <span class="inline-flex items-center gap-1.5">
        @if (askSupported()) {
          <span i18n>Toggle Permission mode</span>
          <kbd hlmKbd class="font-mono font-normal">{{
            keymap.format({ mod: true, shift: true, key: 'a' })
          }}</kbd>
        } @else {
          <span i18n>{{ agentName() }} doesn't support Ask mode; Auto is required.</span>
        }
      </span>
    </ng-template>

    <ng-template #workersLine let-workers="workers">
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex w-fit items-center gap-2.5 rounded-md text-[13px] outline-none focus-visible:ring-2"
        data-testid="workers-line"
        aria-haspopup="menu"
        [hlmDropdownMenuTrigger]="workersMenu"
        [hlmDropdownMenuTriggerData]="{ workers: workers }"
        align="start"
      >
        <svg
          aria-hidden="true"
          class="size-[13px] shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M12 8V4H8" />
          <rect width="16" height="12" x="4" y="8" rx="2" />
          <path d="M2 14h2" />
          <path d="M20 14h2" />
          <path d="M15 13v2" />
          <path d="M9 13v2" />
        </svg>
        <span i18n
          >Started {{ workers.length }} {workers.length, plural, =1 {worker} other {workers}} ·
          {{ finishedCount(workers) }} finished</span
        >
      </button>
    </ng-template>

    <ng-template #workersMenu let-workers="workers">
      <hlm-dropdown-menu class="w-72 rounded-xl" data-testid="workers-line-menu">
        @for (worker of workers; track worker.sessionId) {
          <button
            type="button"
            hlmDropdownMenuItem
            class="h-auto items-start justify-start gap-2.5 py-2 text-start"
            data-testid="workers-line-item"
            (triggered)="openWorkerInGraph(worker.sessionId)"
          >
            <app-agent-tile
              [agentId]="worker.agentId ?? ''"
              [name]="worker.agentName ?? worker.title"
              size="sm"
            />
            <span class="flex min-w-0 flex-1 flex-col text-start">
              <span class="truncate font-medium">{{ worker.title }}</span>
              @if (worker.modelName ?? worker.agentName; as model) {
                <span class="text-muted-foreground truncate text-xs">{{ model }}</span>
              }
            </span>
            <span class="text-muted-foreground shrink-0 text-xs">
              @switch (worker.state) {
                @case ('idle') {
                  @switch (worker.stageOutcome?._tag) {
                    @case ('cancelled') {
                      <ng-container i18n>Stopped</ng-container>
                    }
                    @case ('failed') {
                      @if (worker.stageOutcome?.reason === 'interrupted') {
                        <ng-container i18n>Interrupted</ng-container>
                      } @else {
                        <ng-container i18n>Failed</ng-container>
                      }
                    }
                    @case ('refused') {
                      <ng-container i18n>Refused</ng-container>
                    }
                    @case ('cutShort') {
                      <ng-container i18n>Cut short</ng-container>
                    }
                    @default {
                      <ng-container i18n>Done</ng-container>
                    }
                  }
                }
                @case ('unknown') {
                  <ng-container i18n>Reconnecting</ng-container>
                }
                @default {
                  <ng-container i18n>Running</ng-container>
                }
              }
            </span>
          </button>
        }
      </hlm-dropdown-menu>
    </ng-template>

    <ng-template #modeMenu>
      <hlm-dropdown-menu class="w-44 rounded-xl" data-testid="permission-mode-menu">
        <button
          type="button"
          hlmDropdownMenuRadio
          [keepOpen]="false"
          [checked]="permissionMode() === 'ask'"
          [disabled]="!askSupported()"
          data-testid="permission-mode-ask"
          (triggered)="onModeChange('ask')"
        >
          <ng-container i18n>Ask</ng-container>
          <hlm-dropdown-menu-radio-indicator />
        </button>
        <button
          type="button"
          hlmDropdownMenuRadio
          [keepOpen]="false"
          [checked]="permissionMode() === 'auto'"
          data-testid="permission-mode-auto"
          (triggered)="onModeChange('auto')"
        >
          <ng-container i18n>Auto</ng-container>
          <hlm-dropdown-menu-radio-indicator />
        </button>
      </hlm-dropdown-menu>
    </ng-template>

    <ng-template #stopTip>
      <div class="flex flex-col gap-0.5 text-left">
        <span class="inline-flex items-center gap-1.5 font-medium">
          <span i18n>Stop turn</span>
          <kbd hlmKbd class="font-mono font-normal">{{ keymap.format({ key: 'Escape' }) }}</kbd>
        </span>
        <span class="text-background/75 text-[11px]" i18n>Cancels the current turn</span>
      </div>
    </ng-template>

    <ng-template #stopWaitingTip>
      <span i18n>Stopping turn…</span>
    </ng-template>

    <ng-template #stopAgentTip>
      <div class="flex flex-col gap-0.5 text-left">
        <span class="font-medium" i18n>Force stop {{ agentName() }}</span>
        <span class="text-background/75 text-[11px]" i18n>
          Terminates the unresponsive Agent process
        </span>
      </div>
    </ng-template>

    @if (selectionQuote(); as sel) {
      <button
        hlmBtn
        type="button"
        variant="secondary"
        size="xs"
        class="bg-popover text-popover-foreground border-border hover:bg-accent absolute z-20 h-7 gap-1.5 rounded-full border px-2.5 shadow-md"
        data-testid="selection-quote-button"
        [style.top.px]="sel.top"
        [style.left.px]="sel.left"
        (mousedown)="$event.preventDefault()"
        (click)="quoteSelection(sel)"
      >
        <svg
          aria-hidden="true"
          class="size-3.5 shrink-0"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path
            d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"
          />
          <path
            d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"
          />
        </svg>
        <span i18n>Quote</span>
        <kbd hlmKbd class="font-mono text-[11px] font-normal">{{ quoteShortcutLabel }}</kbd>
      </button>
    }

    @if (handoffDialog(); as dialog) {
      <app-handoff-dialog
        [sessionId]="sessionId()"
        [kind]="dialog.kind"
        [targetAgentId]="dialog.targetAgentId"
        [targetModel]="dialog.targetModel"
        [currentProjectId]="projectId()"
        [preferOtherProject]="dialog.preferOtherProject === true"
        [cancelGrace]="live()?.cancelGrace"
        [attempts]="handoffAttempts()"
        (closed)="handoffDialog.set(null)"
        (committed)="onHandoffCommitted($event)"
        (attemptRecorded)="onHandoffAttemptRecorded($event)"
      />
    }

    <app-rewind-dialog
      [review]="rewindReview()"
      [busy]="rewindBusy()"
      (cancelled)="cancelRewind()"
      (confirmed)="confirmRewind()"
    />

    <hlm-alert-dialog
      [state]="stopAgentConfirm() === null ? 'closed' : 'open'"
      (stateChanged)="onStopAgentConfirmStateChange($event)"
    >
      <hlm-alert-dialog-content
        *hlmAlertDialogPortal="let ctx"
        data-testid="stop-agent-confirm-dialog"
      >
        @if (stopAgentConfirm(); as prompt) {
          <hlm-alert-dialog-header>
            <h2
              hlmAlertDialogTitle
              class="font-display text-xl font-normal"
              data-testid="stop-agent-confirm-title"
              i18n
            >
              Stop {{ prompt.agentName }}?
            </h2>
            <p hlmAlertDialogDescription data-testid="stop-agent-confirm-description">
              {{ stopAgentConfirmDescription() }}
            </p>
          </hlm-alert-dialog-header>
          <hlm-alert-dialog-footer>
            <button
              hlmAlertDialogCancel
              data-testid="stop-agent-confirm-cancel"
              (click)="dismissStopAgentConfirm()"
              i18n
            >
              Cancel
            </button>
            <button
              hlmAlertDialogAction
              variant="destructive"
              data-testid="stop-agent-confirm-action"
              (click)="confirmStopAgent()"
              i18n
            >
              Stop Agent
            </button>
          </hlm-alert-dialog-footer>
        }
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>

    <hlm-alert-dialog
      [state]="showHandoffPrompt() !== null ? 'open' : 'closed'"
      (closed)="dismissHandoffPrompt()"
    >
      <hlm-alert-dialog-content
        *hlmAlertDialogPortal="let ctx"
        data-testid="context-handoff-prompt-dialog"
      >
        @if (showHandoffPrompt(); as prompt) {
          <hlm-alert-dialog-header>
            <h2 hlmAlertDialogTitle i18n>Context is {{ prompt.percent }}% full</h2>
            <p hlmAlertDialogDescription data-testid="context-handoff-prompt-description" i18n>
              Start a Summary handoff to continue in a fresh Session with a compact summary of this
              conversation?
            </p>
          </hlm-alert-dialog-header>
          <hlm-alert-dialog-footer>
            <button
              hlmAlertDialogCancel
              type="button"
              data-testid="context-handoff-prompt-cancel"
              (click)="dismissHandoffPrompt()"
              i18n
            >
              Cancel
            </button>
            <button
              hlmAlertDialogAction
              type="button"
              data-testid="context-handoff-prompt-confirm"
              (click)="confirmHandoffPrompt(prompt.used)"
              i18n
            >
              Start handoff
            </button>
          </hlm-alert-dialog-footer>
        }
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class SessionView implements OnInit {
  protected readonly isAllowedExternalUrl = isAllowedExternalUrl;
  protected readonly isPrLinkUrl = isPullRequestUrl;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  protected readonly keymap = inject(Keymap);
  private readonly carets = inject(ComposerCarets);
  private readonly limitationNotices = inject(ModelsLimitationNotices);
  private readonly composerBridge = inject(ComposerBridge);
  private readonly destroyRef = inject(DestroyRef);
  private readonly runtime = inject(EffectRuntime);
  private readonly deviceScope = inject(DeviceScope, { optional: true });
  private readonly remoteDevices = inject(RemoteDevices);
  private readonly tabs = inject(Tabs);
  private readonly flowPane = inject(FlowPaneState);
  protected readonly flowView = inject(FLOW_PANE_VIEW);
  protected readonly viewModeState = inject(ViewModeState);
  protected readonly flowResponseCollapsed = signal(false);
  protected readonly flowChatOpen = signal(false);
  protected readonly flowModeActive = computed(
    () => this.viewModeState.mode() === 'flow' && this.flowView !== null && !this.fresh(),
  );
  protected readonly visibleFlowChatMessages = computed(() => {
    const parentId = this.live()?.parentSessionId;
    return this.thread().messages.filter(
      (msg) => !isHiddenWorkerMessage(msg.from, parentId) && msg.text.trim() !== '',
    );
  });
  protected readonly flowResponseMessage = computed((): ThreadMessage | null => {
    const messages = this.thread().messages;
    const selectedTurn = this.flowPane.selectedTurnId(this.sessionId());
    if (selectedTurn !== null) {
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (msg?.role === 'agent' && msg.turnId === selectedTurn && msg.text.trim() !== '') {
          return msg;
        }
      }
    }
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg?.role === 'agent' && msg.text.trim() !== '') return msg;
    }
    return null;
  });
  private readonly aborts = new AbortController();
  private readonly composerInput = viewChild<ElementRef<HTMLTextAreaElement>>('composerInput');
  private readonly composerBackdrop = viewChild<ElementRef<HTMLElement>>('composerBackdrop');
  private readonly threadFindInput = viewChild<ElementRef<HTMLInputElement>>('threadFindInput');
  private readonly composerCaret = signal<{ readonly start: number; readonly end: number }>({
    start: 0,
    end: 0,
  });
  private dismissedSlash: { readonly start: number; readonly query: string } | null = null;
  private composerTouched = false;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private initialFocusDone = false;
  private caretApplied = false;

  protected openTurnInFlow(turnId: TurnId, followLive: boolean): void {
    this.flowPane.openTurn(this.sessionId(), turnId, { followLive });
  }

  readonly sessionId = input.required<SessionId>();
  readonly paneId = input<PaneId | null>(null);
  readonly panelId = input<PanelId | null>(null);
  readonly projectId = input<ProjectId | null>(null);
  /** The Project's name, for the fresh-Session greeting. */
  readonly projectName = input('');
  /** Whether this Session's Panel is currently focused; gates global shortcuts and mount focus. */
  readonly focused = input(true);
  readonly messageSent = output<SessionId>();
  /** The Session no longer exists (deleted, or a draft that vanished on its Device). */
  readonly gone = output();

  protected readonly thread = signal<Thread>(emptyThread);
  /** Whether the Session's events arrive: before the first one, while they do, or never (the Session is gone). */
  protected readonly following = signal<'loading' | 'following' | 'failed'>('loading');
  protected readonly projectFolderMissing = signal(false);
  private readonly survivingCheckout = signal(false);
  protected readonly folderMissing = computed(
    () => this.projectFolderMissing() && !this.survivingCheckout(),
  );
  protected readonly worktreeMissing = signal(false);
  protected readonly replacementAvailable = signal(false);
  protected readonly loggingIn = signal(false);
  private loginAborts: AbortController | null = null;
  protected readonly draft = signal('');
  protected readonly images = signal<ReadonlyArray<Attached>>([]);
  protected readonly attachedPastes = signal<ReadonlyArray<ComposerPaste>>([]);
  protected readonly expandedPastes = signal<ReadonlySet<string>>(new Set());
  protected readonly expandedLongMessages = signal<ReadonlySet<MessageId>>(new Set());
  protected readonly copiedMessageId = signal<MessageId | null>(null);
  protected readonly copiedTurnId = signal<TurnId | null>(null);
  private copyTurnTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly lastFinishedTurnId = computed<TurnId | null>(() => {
    const allRows = this.rows();
    for (let i = allRows.length - 1; i >= 0; i--) {
      const row = allRows[i];
      if (row?.type === 'receipt') return row.turnId;
    }
    return null;
  });
  protected readonly pendingSend = signal<{
    readonly text: string;
    readonly images: ReadonlyArray<Attached>;
    readonly quotes: ReadonlyArray<ComposerQuote>;
    readonly pullRequests: ReadonlyArray<ComposerPullRequestAttachment>;
    readonly issues: ReadonlyArray<IssueRef>;
    readonly contexts: ReadonlyArray<ComposerContextAttachment>;
    readonly turnId: TurnId | null;
  } | null>(null);
  protected readonly visiblePendingSend = computed(() => {
    const pending = this.pendingSend();
    if (pending === null) return null;
    if (
      pending.turnId !== null &&
      (this.thread().messages.some((m) => m.turnId === pending.turnId && m.role === 'user') ||
        this.thread().outcomes.has(pending.turnId))
    ) {
      return null;
    }
    return pending;
  });
  private copyTimer: ReturnType<typeof setTimeout> | undefined;
  private pasteSeq = 0;
  protected readonly copyMessageLabel = $localize`Copy message`;
  protected readonly copiedLabel = $localize`Copied`;
  protected readonly editAndRewindLabel = $localize`Edit & rewind`;
  protected readonly checkpoints = signal<ReadonlyArray<RewindCheckpointSummary>>([]);
  protected readonly checkpointByTurn = computed(
    () => new Map(this.checkpoints().map((checkpoint) => [checkpoint.turnId, checkpoint])),
  );
  protected readonly outlineEntries = computed(() =>
    buildThreadOutline(this.thread(), this.checkpointByTurn(), this.live()?.parentSessionId),
  );
  protected readonly activeOutlineMessageId = signal<MessageId | null>(null);
  protected readonly rewindReview = signal<RewindReview | null>(null);
  protected readonly rewindBusy = signal(false);
  protected readonly findOpen = signal(false);
  protected readonly findQuery = signal('');
  protected readonly findMatchIndex = signal(0);
  private readonly globalContextPolicy = signal<ContextPolicy>(DEFAULT_CONTEXT_POLICY);
  private readonly projectContextPolicy = signal<ContextPolicy | undefined>(undefined);
  protected readonly sessionUsageSummary = signal<SessionUsageSummary | null>(null);
  private readonly effectiveContextPolicy = computed<ContextPolicy>(
    () => this.projectContextPolicy() ?? this.globalContextPolicy(),
  );
  private readonly dismissedNudgeAtUsed = signal<number | null>(null);
  private readonly nudgeDismissalVersion = signal(0);
  private readonly contextNudgeThreshold = signal<number | null>(
    DEFAULT_CONTEXT_POLICY.thresholdPercent,
  );
  private readonly contextNudgeScope = computed<ContextNudgeScope | null>(() => {
    const threshold = this.contextNudgeThreshold();
    if (threshold === null) return null;
    const live = this.live();
    return {
      sessionId: this.sessionId(),
      agentContextId: live?.activeContextId ?? live?.agentId ?? '',
      model: this.model()?.value ?? '',
      threshold,
    };
  });
  private readonly composerLoaded = signal(false);
  private lastSaved: ComposerDraft | null = null;
  protected readonly dragging = signal(false);
  protected readonly now = signal(Date.now());
  /** A prompt was sent and its Turn has not shown up yet. */
  private readonly sending = signal(false);
  private readonly worktreePreparation = inject(WorktreePreparation);
  protected readonly pendingWorktreeSend = computed(
    () => this.worktreePreparation.submission(this.sessionId()) ?? null,
  );
  protected readonly stopAgentInterruptedDetail = STOP_AGENT_INTERRUPTED_DETAIL;
  /** `Session.clearContext` is running. */
  protected readonly clearing = signal(false);
  /** `Session.startEmptyContext` is running. */
  protected readonly resolvingMemoryLost = signal(false);
  protected readonly forking = signal(false);
  protected readonly handoffDialog = signal<{
    readonly kind: HandoffKind;
    readonly targetAgentId?: AgentId;
    readonly targetModel?: string;
    readonly preferOtherProject?: boolean;
  } | null>(null);
  protected readonly handoffAttempts = signal<ReadonlyArray<HandoffAttempt>>([]);
  protected readonly stoppingAgent = signal(false);
  protected readonly liveDiffOpen = signal(false);
  protected readonly liveDiffTurnId = signal<TurnId | null>(null);
  protected readonly sessionDiffTurns = computed(() => sessionDiffTurns(this.thread()));
  protected readonly attachedDiffComments = signal<ReadonlyArray<ComposerDiffComment>>([]);
  private readonly expandedDiffComments = signal<ReadonlySet<string>>(new Set());
  private diffCommentSeq = 0;
  protected readonly formatDiffLineLocation = formatDiffLineLocation;
  protected readonly stopAgentConfirm = signal<{
    readonly agentName: string;
    readonly otherWorkingCount: number;
  } | null>(null);
  /** The Session action picker (`Mod+Shift+K`) is open. */
  /** The `/` Commands list is open. */
  protected readonly commandsOpen = signal(false);
  protected readonly commandsPlacement = signal<PopoverPlacement>('down');
  /** Selected index in the filtered Commands list. */
  protected readonly selectedCommand = signal(0);

  protected readonly issueNavigation = inject(IssuesState);
  private readonly contextCache = inject(ContextMentionsCache);
  private readonly prState = inject(PullRequestsState);
  private readonly terminalsState = inject(TerminalsState);
  protected readonly attachedIssues = signal<NonNullable<ComposerDraft['issues']>>([]);
  protected readonly issueMentionOpen = signal(false);
  protected readonly selectedIssueMention = signal(0);
  private readonly issueSummaries = signal<ReadonlyArray<IssueSummary>>([]);
  private readonly issueState = signal<ProjectIssuesState | null>(null);
  private dismissedIssueMention = false;
  private lastIssueLookup = '';
  protected readonly activeIssueMention = computed(() => {
    const caret = this.composerCaret();
    if (caret.start !== caret.end) return null;
    const before = this.draft().slice(0, caret.start);
    const start = before.lastIndexOf('!');
    if (start < 0 || (start > 0 && !/\s/.test(before[start - 1] ?? ''))) return null;
    const query = before.slice(start + 1);
    return /\s/.test(query) ? null : { start, end: caret.start, query };
  });
  protected readonly issueMentionResults = computed(() => {
    if (this.issueState()?.status === 'unbound' || this.issueState()?.status === 'disconnected')
      return [];
    const query = (this.activeIssueMention()?.query ?? '').toLowerCase();
    return this.issueSummaries()
      .filter((issue) => (issue.key + ' ' + issue.title).toLowerCase().includes(query))
      .slice()
      .sort((a, b) => {
        if (query === '' && a.assignedToMe !== b.assignedToMe) return a.assignedToMe ? -1 : 1;
        const aMatch = a.title.toLowerCase().indexOf(query);
        const bMatch = b.title.toLowerCase().indexOf(query);
        if (query !== '' && aMatch !== bMatch)
          return (aMatch < 0 ? 999 : aMatch) - (bMatch < 0 ? 999 : bMatch);
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  });
  protected readonly attachedPullRequests = signal<ReadonlyArray<ComposerPullRequestAttachment>>(
    [],
  );
  protected readonly attachedContexts = signal<ReadonlyArray<ComposerContextAttachment>>([]);
  protected readonly atPickerCategory = signal<AtPickerCategory>('all');
  protected readonly atPickerCategories: ReadonlyArray<{
    readonly id: AtPickerCategory;
    readonly label: string;
  }> = [
    { id: 'all', label: $localize`All` },
    { id: 'session', label: $localize`Sessions` },
    { id: 'pullRequest', label: $localize`PRs` },
    { id: 'git', label: $localize`Git` },
    { id: 'terminal', label: $localize`Terminals` },
  ];
  private readonly sessionCandidates = signal<ReadonlyArray<SessionMentionCandidate>>([]);
  private readonly gitCandidates = signal<ReadonlyArray<GitMentionCandidate>>([]);
  private readonly terminalCandidates = signal<ReadonlyArray<TerminalMentionCandidate>>([]);
  protected readonly contextCandidatesLoading = signal(false);
  private contextLoadSeq = 0;
  protected readonly contextAttachmentKey = composerContextAttachmentKey;
  protected readonly contextAttachmentLabel = contextAttachmentLabel;
  protected readonly contextAttachmentTooltip = contextAttachmentTooltip;
  protected readonly sessionContextPartLabel = sessionContextPartLabel;
  protected readonly sessionContextPartTooltip = sessionContextPartTooltip;
  protected readonly gitContextPartLabel = gitContextPartLabel;
  protected readonly terminalContextPartLabel = terminalContextPartLabel;
  protected readonly prMentionOpen = signal(false);
  protected readonly selectedPrMention = signal(0);
  private dismissedPrMention: { readonly start: number; readonly query: string } | null = null;
  protected readonly fileMentionOpen = signal(false);
  protected readonly selectedFileMention = signal(0);
  protected readonly fileMentionResults = signal<ReadonlyArray<string>>([]);
  protected readonly fileMentionLoading = signal(false);
  private dismissedFileMention: { readonly start: number; readonly query: string } | null = null;
  private fileSearchSeq = 0;
  private historyIndex: number | null = null;
  private historyStash = '';
  protected readonly prLookupSummary = signal<PullRequestSummary | null>(null);
  protected readonly prLookupLoading = signal(false);
  private lastPrLookupKey: string | null = null;
  protected readonly prAttachmentLabel = prAttachmentLabel;
  protected readonly prAttachmentTooltip = prAttachmentTooltip;
  protected readonly prAttachmentKey = composerPullRequestAttachmentKey;
  protected readonly attachedQuotes = signal<ReadonlyArray<ComposerQuote>>([]);
  protected readonly expandedQuotes = signal<ReadonlySet<string>>(new Set());
  protected readonly quoteKey = composerQuoteKey;
  private readonly quoteShortcutBinding = { key: 'q', mod: true, shift: true } as const;
  protected readonly quoteShortcutLabel = this.keymap.format(this.quoteShortcutBinding);
  protected readonly selectionQuote = signal<{
    readonly text: string;
    readonly messageId: MessageId;
    readonly top: number;
    readonly left: number;
  } | null>(null);

  protected readonly activeAtMention = computed(() => {
    const caret = this.composerCaret();
    if (caret.start !== caret.end) return null;
    return parseActiveAtMention(this.draft(), caret.start);
  });

  protected readonly activeFileMention = computed(() => {
    const caret = this.composerCaret();
    if (caret.start !== caret.end) return null;
    return parseActiveFileMention(this.draft(), caret.start);
  });

  protected readonly atPickerCounts = computed(() => {
    const pid = this.projectId();
    const state = this.prState.stateForProject(pid);
    const pullRequests = state?._tag === 'Available' ? state.summaries : [];
    return countAtItemsByCategory({
      sessions: this.sessionCandidates(),
      pullRequests,
      git: this.gitCandidates(),
      terminals: this.terminalCandidates(),
    });
  });

  protected readonly unifiedAtItems = computed((): ReadonlyArray<UnifiedAtItem> => {
    const pid = this.projectId();
    const state = this.prState.stateForProject(pid);
    const baseSummaries = state?._tag === 'Available' ? state.summaries : [];
    const lookup = this.prLookupSummary();
    const summaries =
      lookup !== null && !baseSummaries.some((s) => s.ref.number === lookup.ref.number)
        ? [lookup, ...baseSummaries]
        : baseSummaries;
    const branch = this.composerStatus()?.branch() ?? '';
    const linked = branch ? this.prState.linkForBranch(branch, pid) : null;
    const mention = this.activeAtMention();
    return rankAndFilterAtItems({
      query: mention?.query ?? '',
      category: this.atPickerCategory(),
      sessions: this.sessionCandidates(),
      pullRequests: summaries,
      linkedPrNumber: linked?.primary.ref.number ?? null,
      git: this.gitCandidates(),
      terminals: this.terminalCandidates(),
    });
  });

  protected readonly prMentionResults = computed((): ReadonlyArray<PullRequestSummary> => {
    const pid = this.projectId();
    const state = this.prState.stateForProject(pid);
    const baseSummaries = state?._tag === 'Available' ? state.summaries : [];
    const lookup = this.prLookupSummary();
    const summaries =
      lookup !== null && !baseSummaries.some((s) => s.ref.number === lookup.ref.number)
        ? [lookup, ...baseSummaries]
        : baseSummaries;
    const branch = this.composerStatus()?.branch() ?? '';
    const linked = branch ? this.prState.linkForBranch(branch, pid) : null;
    const mention = this.activeAtMention();
    return rankAndFilterPrs({
      summaries,
      linkedPrNumber: linked?.primary.ref.number ?? null,
      query: mention?.query ?? '',
    });
  });

  protected readonly wrongKindIssue = computed(() => {
    const query = this.activeAtMention()?.query ?? '';
    return /^\d+$/.test(query) && this.issueSummaries().some((item) => item.key === query)
      ? query
      : null;
  });
  protected readonly wrongKindPr = computed(() => {
    const query = this.activeIssueMention()?.query ?? '';
    const state = this.prState.stateForProject(this.projectId());
    return /^\d+$/.test(query) &&
      state?._tag === 'Available' &&
      state.summaries.some((item) => String(item.ref.number) === query)
      ? query
      : null;
  });

  protected readonly running = computed(
    () => this.thread().running !== null || this.live()?.runningTurn !== undefined,
  );
  protected readonly beamActive = computed(() => this.sending() || this.running());
  protected readonly beamAttention = computed(
    () =>
      this.running() && (this.live()?.status === 'blocked' || this.pendingPermission() !== null),
  );
  private readonly composerStatus = viewChild(ComposerStatus);
  protected readonly live = computed(() => this.thread().live);
  /** What the Composer of a Worker explains: only a Spence-owned one takes Messages. */
  protected readonly workerHint = computed(() => {
    const live = this.live();
    if (live?.parentSessionId === undefined) return null;
    return live.workerKind === 'owned'
      ? $localize`Only this Worker sees your message. The parent Turn keeps running.`
      : $localize`Messaging this Worker is not supported.`;
  });
  /** The nearest ancestor of this Session waiting for Permission, from the live states the Tabs follow. */
  private readonly waitingAncestorId = computed((): SessionId | null => {
    const seen = new Set<SessionId>();
    let id = this.live()?.parentSessionId;
    while (id !== undefined && !seen.has(id)) {
      seen.add(id);
      const state = this.tabs.liveState(id);
      if (state?.status === 'blocked') return id;
      id = state?.parentSessionId;
    }
    return null;
  });
  private readonly workerCrumb = computed((): WorkerCrumb | null => {
    const live = this.live();
    if (live?.parentSessionId === undefined) return null;
    const option = live.options.model;
    return {
      parentId: live.parentSessionId,
      agentId: live.agentId ?? '',
      agentName: this.agentName(),
      modelName: option?.choices.find((choice) => choice.id === option.value)?.name ?? null,
      working: this.running(),
      waitingAncestorId: this.waitingAncestorId(),
    };
  });
  /** The Remote device this Session runs on, by name; `null` for a Local Session. */
  protected readonly deviceName = computed((): string | null => {
    const device = this.deviceScope?.device();
    return device === undefined ? null : (this.remoteDevices.nameOf(device) ?? null);
  });
  /**
   * A Remote Session whose Device is not connected: being reached again, or away. `null` while it is connected,
   * and for a Local Session. The Transcript stays readable; sending waits.
   */
  protected readonly deviceAway = computed((): DeviceAway | null => {
    const device = this.deviceScope?.device();
    if (device === undefined) return null;
    switch (this.remoteDevices.statusOf(device)) {
      case 'Online':
        return null;
      case 'Connecting':
      case 'Reconnecting':
        return 'reconnecting';
      case 'Offline':
      case 'NeedsUpdate':
      case 'IdentityChanged':
      case 'UnpairedByOther':
      case undefined:
        return 'offline';
    }
  });
  protected readonly retryingDevice = signal(false);
  protected readonly composerPlaceholder = computed(() => {
    const live = this.live();
    const device = this.deviceName();
    if (live?.parentSessionId !== undefined && live.workerKind === 'owned') {
      return $localize`Message this Worker`;
    }
    // A Remote Session names its Device, so a Message never goes somewhere unexpected.
    return device === null
      ? $localize`Message the Agent`
      : $localize`Message the Agent on ${device}:device:`;
  });
  protected readonly availableAgents = signal<ReadonlyArray<Agent>>([]);
  protected readonly changingAgent = signal(false);
  protected readonly isDraft = computed(() => this.live()?.isDraft === true);
  protected readonly showDraftAgentPicker = computed(
    () =>
      this.isDraft() &&
      this.availableAgents().length > 1 &&
      this.availableAgents().some((agent) => agent.id === this.activeAgentId()),
  );
  protected readonly activeAgentId = computed(() => this.live()?.agentId ?? '');
  protected readonly activeAgent = computed<AgentId | null>(() => this.live()?.agentId ?? null);
  protected readonly owningDeviceId = computed<DeviceId | null>(
    () => this.deviceScope?.device() ?? null,
  );
  protected readonly capabilities = computed(() => this.live()?.capabilities ?? null);
  protected readonly supportsCompaction = computed(
    () => this.capabilities()?.supportsCompaction === true,
  );
  protected readonly compacting = computed(
    () =>
      this.live()?.compacting === true ||
      this.thread().asides.some(
        (aside) => aside.item._tag === 'Compaction' && aside.item.status === 'running',
      ),
  );
  protected readonly askSupported = computed(() => this.capabilities()?.askMode !== false);
  protected readonly modelsSupported = computed(() => this.capabilities()?.models !== false);
  protected readonly effortSupported = computed(() => this.capabilities()?.effort !== false);
  protected readonly modelsLimitation = computed(() => {
    const note = this.live()?.modelsLimitation;
    return note !== undefined && note !== '' ? note : null;
  });
  protected readonly agentStatus = computed(() => this.live()?.agentStatus);
  protected readonly cancelGrace = computed(() => this.live()?.cancelGrace);
  protected readonly stopAgentWaiting = computed(
    () => (this.running() || this.compacting()) && this.cancelGrace()?.phase === 'waiting',
  );
  protected readonly stopAgentReady = computed(
    () => (this.running() || this.compacting()) && this.cancelGrace()?.phase === 'ready',
  );
  protected readonly unconfirmedExit = computed(() => this.live()?.unconfirmedExit);
  protected readonly stopAgentConfirmDescription = computed(() => {
    const prompt = this.stopAgentConfirm();
    if (prompt === null) return '';
    return prompt.otherWorkingCount === 1
      ? $localize`Stopping ${prompt.agentName} will also interrupt 1 other working Session.`
      : $localize`Stopping ${prompt.agentName} will also interrupt ${prompt.otherWorkingCount} other working Sessions.`;
  });
  protected readonly controlsLoading = computed(() => this.agentStatus() === 'starting');
  protected readonly controlsDisabled = computed(() => this.agentStatus() !== 'ready');

  protected readonly model = computed(() => this.live()?.options.model);
  protected readonly effort = computed(() => this.live()?.options.effort);
  protected readonly modelChangePreservesContext = computed(
    () => this.capabilities()?.modelChangePreservesContext !== false,
  );
  /**
   * The Agents in the picker's sidebar; the current one alone until the catalog has loaded. An Agent that cannot carry
   * the cross-device tools says so (it keeps Remote access and messages from people).
   */
  protected readonly menuAgents = computed(
    (): ReadonlyArray<{ id: string; name: string; crossDeviceTools: boolean }> => {
      const all = this.availableAgents();
      return all.length > 0
        ? all.map((agent) => ({
            id: agent.id,
            name: agent.name,
            crossDeviceTools: agent.capabilities.crossDeviceTools,
          }))
        : [
            {
              id: this.activeAgentId(),
              name: this.agentName(),
              crossDeviceTools: this.capabilities()?.crossDeviceTools !== false,
            },
          ];
    },
  );
  protected readonly canSwitchAgent = computed(
    () => this.showDraftAgentPicker() && !this.changingAgent() && !this.running(),
  );
  protected readonly permissionLabel = computed(() =>
    this.permissionMode() === 'ask'
      ? $localize`Permission mode: Ask`
      : $localize`Permission mode: Auto`,
  );
  protected readonly pickerLabel = computed(
    () => $localize`Agent, model and effort: ${this.agentName()}`,
  );

  private readonly workflowPrefix = computed(() =>
    /^\s*\/(coordinate|divide-and-conquer)(?=\s|$)\s*/.exec(this.draft()),
  );
  protected readonly workflowArmed = computed<WorkflowKind | undefined>(() => {
    const workflow = this.workflowPrefix()?.[1];
    return workflow === 'coordinate' || workflow === 'divide-and-conquer' ? workflow : undefined;
  });

  protected readonly commands = computed<ReadonlyArray<Command>>(() => {
    const owner: ActionOwner = { kind: 'spence', name: $localize`Spence` };
    const spence: Array<Command> = [
      {
        id: 'spence:coordinate',
        name: 'coordinate',
        invocation: '/coordinate',
        owner,
        kind: 'command',
        description: $localize`Coordinate and verify the next Turn.`,
      },
      {
        id: 'spence:divide-and-conquer',
        name: 'divide-and-conquer',
        invocation: '/divide-and-conquer',
        owner,
        kind: 'command',
        description: $localize`Plan, implement, and verify the next Turn in stages.`,
      },
      {
        id: 'spence:clear',
        name: 'clear',
        invocation: '/clear',
        owner,
        kind: 'command',
        description: $localize`Start a fresh context window for this Session.`,
      },
    ];
    if (this.supportsCompaction()) {
      spence.push({
        id: 'spence:compact',
        name: 'compact',
        invocation: '/compact',
        owner,
        kind: 'command',
        description: $localize`Summarize earlier messages to free context space.`,
      });
    }
    const reserved = new Set(spence.map((command) => command.name.toLowerCase()));
    const agent = (this.live()?.commands ?? []).filter(
      (command) => !reserved.has(command.name.toLowerCase()),
    );
    return [...spence, ...agent];
  });

  protected readonly agentCommandsAvailable = computed(
    () => (this.live()?.commands ?? []).length > 0,
  );

  protected readonly forkLineage = computed(() => this.live()?.forkLineage);
  protected readonly forks = computed(() => this.live()?.forks ?? []);
  protected readonly showAllUpdates = signal(false);
  private readonly allRows = computed(() => threadRows(this.thread(), this.forks()));
  private readonly hiddenUpdateIds = computed(() => {
    const byTurn = new Map<string, ThreadMessage[]>();
    for (const message of this.thread().messages) {
      if (message.role !== 'agent') continue;
      const messages = byTurn.get(message.turnId) ?? [];
      messages.push(message);
      byTurn.set(message.turnId, messages);
    }
    return new Set(
      [...byTurn.values()].flatMap((messages) =>
        messages.length > 5
          ? messages
              .slice(0, -3)
              .filter((message) => message.images.length === 0)
              .map((message) => message.id)
          : [],
      ),
    );
  });
  protected readonly hiddenUpdateCount = computed(() =>
    this.showAllUpdates() ? 0 : this.hiddenUpdateIds().size,
  );
  protected readonly rows = computed(() =>
    this.showAllUpdates()
      ? this.allRows()
      : this.allRows().filter(
          (row) => row.type !== 'message' || !this.hiddenUpdateIds().has(row.message.id),
        ),
  );
  /** Fork hangs off the last Turn, so it needs a finished reply and an idle Agent. */
  protected readonly canFork = computed(
    () =>
      this.forking() ||
      (this.rows().length >= 2 &&
        !this.running() &&
        !this.compacting() &&
        !this.clearing() &&
        this.agentStatus() !== undefined),
  );
  /** Something was sent, or the thread already has messages: the Session has left its fresh state. */
  private readonly started = computed(
    () => this.rows().length > 0 || this.sending() || this.running(),
  );
  /** A Session with no messages yet: the greeting shows and the Composer sits in the middle. */
  protected readonly fresh = computed(() => this.following() === 'following' && !this.started());
  protected readonly freshBoundaryType = computed<'cleared' | 'compacted' | null>(() => {
    if (this.trailingDividers().some((divider) => divider.reason === 'cleared')) {
      return 'cleared';
    }
    if (this.running() || this.pendingPermission() !== null || this.queue().length > 0) {
      return null;
    }
    const last = this.rows().at(-1);
    if (
      last?.type === 'aside' &&
      last.aside.item._tag === 'Compaction' &&
      (last.aside.item.status === 'running' || last.aside.item.status === 'done')
    ) {
      return 'compacted';
    }
    return null;
  });
  private readonly freshBoundaryKey = computed<string | null>(() => {
    const kind = this.freshBoundaryType();
    if (kind === null) return null;
    if (kind === 'cleared') return `cleared:${this.thread().dividers.length}`;
    const last = this.rows().at(-1);
    return last?.type === 'aside' ? `compacted:${last.aside.key}` : null;
  });
  protected readonly freshBoundaryHeight = signal(240);
  private lastFreshBoundaryKey: string | null = null;
  private pendingFreshBoundaryScroll = false;
  private readonly threadScroller = viewChild<ElementRef<HTMLElement>>('threadScroller');
  private scroller: HTMLElement | null = null;
  private isRestoringScroll = false;
  private lastScrollTop: number | undefined;
  /** The thread is scrolled well above its end. */
  protected readonly awayFromBottom = signal(false);
  protected readonly greeting = computed(() => greetingFor(new Date().getHours()));
  /**
   * The pickers fade out once the Session has started and come back while the pointer is over the Composer or
   * focus is inside them, so they stay reachable.
   */
  protected readonly pickersClass = computed(() =>
    this.started()
      ? 'flex flex-wrap items-center gap-1.5 opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/composer:opacity-100 focus-within:opacity-100'
      : 'flex flex-wrap items-center gap-1.5 opacity-100 transition-opacity duration-150 motion-reduce:transition-none',
  );
  protected readonly runningPlan = computed(() => runningWork(this.thread())?.plan ?? null);

  private readonly commandInvocations = computed(
    () => new Set(this.commands().map((command) => command.invocation.toLowerCase())),
  );
  protected readonly composerSegments = computed(() =>
    splitComposerSegments(this.draft(), this.commandInvocations()),
  );
  protected readonly hasCommandHighlight = computed(() =>
    this.composerSegments().some((segment) => segment.isCommand),
  );
  protected readonly composerTextareaClass = computed(() =>
    this.hasCommandHighlight()
      ? 'caret-foreground selection:bg-working/20 relative z-10 max-h-48 rounded-none border-0 bg-transparent px-1 py-0.5 text-[14.5px] leading-relaxed text-transparent shadow-none focus-visible:ring-0 dark:bg-transparent'
      : 'relative z-10 max-h-48 rounded-none border-0 bg-transparent px-1 py-0.5 text-[14.5px] leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent',
  );
  private readonly activeSlash = computed(() => {
    const { start, end } = this.composerCaret();
    return activeSlashToken(this.draft(), start, end);
  });
  protected readonly commandFilter = computed(() => this.activeSlash()?.query ?? '');

  protected readonly filteredCommands = computed(() => {
    const filter = this.commandFilter().toLowerCase();
    if (filter === '') return this.commands();
    return this.commands().filter((command) => {
      const haystack = [command.name, command.invocation, command.description ?? '']
        .join(' ')
        .toLowerCase();
      return haystack.includes(filter);
    });
  });

  /** The filtered entries, grouped by owner (Spence first, then the Agent's own catalog order). */
  protected readonly commandGroups = computed(() => {
    const groups = new Map<
      string,
      {
        readonly key: string;
        readonly label: string;
        readonly entries: Array<{ readonly command: Command; index: number }>;
      }
    >();
    for (const command of this.filteredCommands()) {
      const key = `${command.owner.kind}:${command.owner.name}`;
      const group = groups.get(key) ?? {
        key,
        label: command.owner.name,
        entries: [],
      };
      group.entries.push({ command, index: 0 });
      groups.set(key, group);
    }
    let index = 0;
    for (const group of groups.values()) {
      for (const entry of group.entries) {
        entry.index = index;
        index += 1;
      }
    }
    return [...groups.values()];
  });

  protected readonly orderedCommands = computed(() =>
    this.commandGroups().flatMap((group) => group.entries.map((entry) => entry.command)),
  );

  protected readonly commandStatus = computed(() => {
    if (this.commandFilter() !== '') return null;
    const live = this.live();
    if (live === null || live === undefined) return null;
    if (!live.commandsLoaded) {
      return live.agentStatus === 'starting'
        ? $localize`Loading Agent actions…`
        : $localize`No Agent actions advertised.`;
    }
    return this.agentCommandsAvailable() ? null : $localize`No Agent actions advertised.`;
  });

  private dragCount = 0;
  private sentTurn: Thread['messages'][number]['turnId'] | null = null;

  protected readonly agentName = computed(() => this.thread().live?.agentName ?? $localize`Agent`);
  private readonly toolbar = inject(SessionToolbar);
  private readonly locale = inject(LOCALE_ID);
  private readonly toolbarActions = computed(() =>
    sessionActions({
      running: this.running(),
      compacting: this.compacting(),
      clearing: this.clearing(),
      agentStatus: this.agentStatus(),
      supportsCompaction: this.supportsCompaction(),
      agentName: this.agentName(),
    }),
  );
  private readonly toolbarContext = computed(() =>
    contextSummary(this.contextUsage(), this.locale),
  );
  protected readonly contextUsage = computed(
    () => this.thread().live?.contextUsage ?? { _tag: 'unavailable' as const },
  );
  protected readonly attachDisabled = computed(() => {
    const live = this.thread().live;
    return (
      this.workflowArmed() === undefined &&
      live !== null &&
      live.agentStatus === 'ready' &&
      !live.canAttachImages
    );
  });
  protected readonly attachTooltip = computed(() =>
    this.attachDisabled() ? $localize`${this.agentName()} can't take images` : null,
  );
  protected readonly imagesBlocked = computed(() => {
    const live = this.thread().live;
    return (
      this.workflowArmed() === undefined &&
      this.images().length > 0 &&
      live !== null &&
      live.agentStatus === 'ready' &&
      !live.canAttachImages
    );
  });
  protected readonly imageLimitsSummary = computed(() => {
    if (this.attachDisabled()) return null;
    const limits = this.live()?.imageLimits;
    if (limits === undefined) return null;
    const count = this.images().length;
    const maxSize = formatImageLimitBytes(limits.maxBase64Bytes);
    const maxDim = limits.maxDimensionPx;
    return {
      label: $localize`${count}/${limits.maxPerMessage} images · max ${maxSize} base64 · ${maxDim} px`,
      atCap: count >= limits.maxPerMessage,
    };
  });
  protected readonly referenceLimitsSummary = computed(() => {
    const count =
      this.attachedPullRequests().length +
      this.attachedIssues().length +
      this.attachedContexts().length;
    if (count === 0) return null;
    const max = MAX_COMPOSER_PULL_REQUESTS;
    return {
      label: $localize`${count}/${max} references`,
      atCap: count >= max,
    };
  });
  protected readonly memoryLost = computed(() => this.live()?.memoryLost === true);
  protected readonly queue = computed(() => this.live()?.queue ?? []);
  /** The Composer holds something the Agent can take, and nothing blocks sending it. */
  protected readonly composerReady = computed(() => {
    if (
      this.deviceAway() !== null ||
      this.compacting() ||
      this.sending() ||
      this.stoppingAgent() ||
      this.imagesBlocked() ||
      this.folderMissing() ||
      this.worktreeMissing() ||
      this.unconfirmedExit() !== undefined ||
      this.memoryLost()
    ) {
      return false;
    }
    const status = this.agentStatus();
    if (this.workflowArmed() === undefined && status !== 'ready' && status !== 'stopped')
      return false;
    return (
      this.draft().trim() !== '' ||
      this.images().length > 0 ||
      this.attachedPastes().length > 0 ||
      this.attachedDiffComments().length > 0 ||
      this.attachedIssues().length > 0 ||
      this.attachedPullRequests().length > 0 ||
      this.attachedContexts().length > 0
    );
  });
  protected readonly attachmentBudget = computed(() => {
    const imageBytes = this.images().reduce((sum, img) => sum + img.data.length * 0.75, 0);
    const quoteChars = this.attachedQuotes().reduce((sum, q) => sum + q.text.length, 0);
    const pasteChars = this.attachedPastes().reduce((sum, p) => sum + p.chars, 0);
    const diffCommentChars = this.attachedDiffComments().reduce(
      (sum, c) => sum + c.body.length + c.snippet.length + c.path.length,
      0,
    );
    return composerAttachmentBudget({
      imageCount: this.images().length,
      maxImages: this.live()?.imageLimits?.maxPerMessage ?? null,
      imageBytes,
      prCount: this.attachedPullRequests().length,
      maxPrs: MAX_COMPOSER_PULL_REQUESTS,
      quoteCount: this.attachedQuotes().length,
      maxQuotes: MAX_COMPOSER_QUOTES,
      quoteChars,
      pasteCount: this.attachedPastes().length,
      maxPastes: MAX_COMPOSER_PASTES,
      pasteChars,
      diffCommentCount: this.attachedDiffComments().length,
      maxDiffComments: MAX_COMPOSER_DIFF_COMMENTS,
      diffCommentChars,
      contextCount: this.attachedContexts().length,
    });
  });
  protected readonly findMatches = computed(() =>
    this.findOpen()
      ? findThreadMatches(this.thread().messages, this.findQuery(), this.live()?.parentSessionId)
      : [],
  );
  protected readonly activeFindMessageId = computed(() => {
    const matches = this.findMatches();
    if (matches.length === 0) return null;
    const index = Math.min(this.findMatchIndex(), matches.length - 1);
    return matches[index]?.messageId ?? null;
  });
  protected readonly showContextNudge = computed(() => {
    if (
      this.running() ||
      this.compacting() ||
      this.clearing() ||
      this.memoryLost() ||
      this.deviceAway() !== null
    ) {
      return null;
    }
    const threshold = this.contextNudgeThreshold();
    const nudge = contextNudgeState(this.contextUsage(), threshold);
    if (nudge === null) return null;
    this.nudgeDismissalVersion();
    const scope = this.contextNudgeScope();
    if (scope !== null && isContextNudgeDismissed(scope)) return null;
    return nudge;
  });
  protected readonly showHandoffPrompt = computed(() => {
    if (
      this.running() ||
      this.compacting() ||
      this.clearing() ||
      this.memoryLost() ||
      this.deviceAway() !== null
    ) {
      return null;
    }
    const policy = this.effectiveContextPolicy();
    if (policy.action !== 'promptHandoff') return null;
    const nudge = contextNudgeState(this.contextUsage(), policy.thresholdPercent);
    if (nudge === null) return null;
    if (this.dismissedNudgeAtUsed() === nudge.used) return null;
    return nudge;
  });
  protected readonly canSend = computed(
    () =>
      !this.running() &&
      this.pendingWorktreeSend() === null &&
      this.composerReady() &&
      !(this.live()?.parentSessionId !== undefined && this.live()?.workerKind !== 'owned'),
  );
  protected readonly lastTurnRecovery = computed(() => lastTurnRecovery(this.thread()));
  protected readonly canRetryLastTurn = computed(() => {
    if (this.lastTurnRecovery() === null) return false;
    if (
      this.running() ||
      this.sending() ||
      this.compacting() ||
      this.clearing() ||
      this.stoppingAgent() ||
      this.deviceAway() !== null ||
      this.folderMissing() ||
      this.worktreeMissing() ||
      this.unconfirmedExit() !== undefined ||
      this.memoryLost()
    ) {
      return false;
    }
    const status = this.agentStatus();
    if (status !== 'ready' && status !== 'stopped') return false;
    return !(this.live()?.parentSessionId !== undefined && this.live()?.workerKind !== 'owned');
  });
  protected readonly editingQueued = signal<MessageId | null>(null);
  protected readonly draggedQueueId = signal<MessageId | null>(null);
  protected readonly dragOverQueueId = signal<MessageId | null>(null);
  /** The send mode this Session chose; until it does, the Setting’s default. */
  protected readonly sendMode = signal<SendMode | null>(null);
  private readonly defaultSendMode = signal<SendMode>('queue');
  /** What a send does while a Turn runs: Steer only where the Agent can be steered. */
  protected readonly effectiveSendMode = computed((): SendMode => {
    const mode = this.sendMode() ?? this.defaultSendMode();
    return mode === 'steer' ? 'steer' : 'queue';
  });
  /** The Composer can send: as a Turn when idle, in the send mode while one runs. */
  protected readonly canSubmit = computed(() =>
    this.running() ? this.composerReady() : this.canSend(),
  );

  protected readonly skillLabel = $localize`Skill`;
  protected readonly commandLabel = $localize`Command`;
  protected readonly permissionMode = computed(() => this.thread().permissionMode ?? 'auto');
  protected readonly workflowInterruptedDetail = WORKFLOW_INTERRUPTED_DETAIL;
  protected readonly pendingPermission = computed((): DockPermission | null => {
    const turnId = this.thread().running;
    if (turnId === null) return null;
    const request = this.thread().permissions.find(
      (permission) => permission.turnId === turnId && permission.state._tag === 'pending',
    );
    if (request === undefined) return null;
    const step = this.thread().steps.find((existing) => existing.id === request.stepId) ?? null;
    const options = [...request.options].sort((a, b) => optionOrder(a.kind) - optionOrder(b.kind));
    return {
      turnId,
      requestId: request.id,
      title: request.workflowSource?.title ?? step?.title ?? '',
      step,
      workflowSource: request.workflowSource,
      options,
    };
  });
  protected readonly sortedOptions = computed(() => this.pendingPermission()?.options ?? []);

  constructor() {
    effect(() => {
      this.sessionId();
      this.clearDiffComments();
    });
    effect(() => {
      const req = this.flowPane.permissionJumpRequest();
      if (req === null || req.sessionId !== this.sessionId()) return;
      const dock = this.host.nativeElement.querySelector('app-dock');
      if (dock instanceof HTMLElement) {
        dock.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        const btn = dock.querySelector<HTMLElement>('button:not([disabled])');
        btn?.focus();
      }
    });
    effect(() => {
      const req = this.flowPane.rewindRequest();
      if (req === null || req.sessionId !== this.sessionId()) return;
      void this.startRewind(req.turnId);
    });
    effect(() => {
      const req = this.flowPane.composerFocusRequest();
      if (req === null || req.sessionId !== this.sessionId()) return;
      queueMicrotask(() => {
        this.composerInput()?.nativeElement.focus({ preventScroll: true });
      });
    });
    effect((onCleanup) => {
      const req = this.flowPane.threadJumpRequest();
      if (req === null || req.sessionId !== this.sessionId()) return;
      const target = this.host.nativeElement.querySelector<HTMLElement>(
        `[data-turn-id="${req.turnId}"]`,
      );
      if (target === null) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const highlightClasses = ['ring-2', 'ring-ring/60', 'rounded-md', 'transition-shadow'];
      target.setAttribute('data-flow-highlight', 'true');
      target.classList.add(...highlightClasses);
      const timer = setTimeout(() => {
        target.removeAttribute('data-flow-highlight');
        target.classList.remove(...highlightClasses);
      }, 1500);
      onCleanup(() => {
        clearTimeout(timer);
        target.removeAttribute('data-flow-highlight');
        target.classList.remove(...highlightClasses);
      });
    });
    void this.runtime.run(DesktopApi.use((api) => api['Settings.get']())).then((exit) => {
      if (Exit.isSuccess(exit)) {
        this.defaultSendMode.set(exit.value.sendMode);
        const policy = resolveContextPolicy(exit.value);
        this.globalContextPolicy.set(policy);
        this.contextNudgeThreshold.set(
          exit.value.contextNudgeThreshold !== undefined
            ? exit.value.contextNudgeThreshold
            : policy.action === 'off'
              ? null
              : policy.thresholdPercent,
        );
      }
    });
    effect(() => {
      const usage = this.contextUsage();
      const threshold = this.contextNudgeThreshold();
      if (
        threshold === null ||
        usage._tag !== 'reported' ||
        usage.capacity <= 0 ||
        (usage.used / usage.capacity) * 100 >= threshold
      ) {
        return;
      }
      clearContextNudgeDismissal(this.sessionId());
      this.nudgeDismissalVersion.update((v) => v + 1);
    });
    effect(() => {
      const projectId = this.projectId();
      const device = this.owningDeviceId() ?? undefined;
      this.projectContextPolicy.set(undefined);
      if (this.deviceAway() !== null) return;
      void this.runtime
        .run(DesktopApi.use((api) => api['Projects.list']()).pipe(onDevice(device)))
        .then((exit) => {
          if (Exit.isSuccess(exit)) {
            const found = exit.value.find((p) => p.id === projectId);
            this.projectContextPolicy.set(found?.settings.contextPolicy);
          }
        });
    });
    effect(() => {
      const sessionId = this.sessionId();
      const device = this.owningDeviceId() ?? undefined;
      const isRunning = this.running();
      if (isRunning || this.deviceAway() !== null) return;
      void this.runtime
        .run(
          DesktopApi.use((api) => api['Session.usageSummary']({ sessionId })).pipe(
            onDevice(device),
          ),
        )
        .then((exit) => {
          if (Exit.isSuccess(exit) && this.sessionId() === sessionId) {
            this.sessionUsageSummary.set(exit.value);
          }
        });
    });
    this.destroyRef.onDestroy(() => {
      if (this.copyTimer !== undefined) clearTimeout(this.copyTimer);
    });
    effect((onCleanup) => {
      const sessionId = this.sessionId();
      const cwd = this.live()?.cwd;
      const projectId = this.projectId();
      const projectFolderMissing = this.projectFolderMissing();
      this.survivingCheckout.set(false);
      this.replacementAvailable.set(false);
      if (cwd === undefined || this.deviceAway() !== null) return;
      const abort = new AbortController();
      onCleanup(() => abort.abort());
      const checkBinding = Effect.fnUntraced({ self: this }, function* () {
        const api = yield* DesktopApi;
        const missing = yield* api['Worktrees.bindingMissing']({ sessionId });
        this.worktreeMissing.set(missing);
        if (!projectFolderMissing || projectId === null) return;
        const result = yield* api['Worktrees.listProject']({ projectId });
        const usable =
          result._tag === 'Available'
            ? result.entries.filter((entry) => !entry.missing && entry.status !== null)
            : [];
        this.replacementAvailable.set(usable.some((entry) => entry.isPrimary));
        this.survivingCheckout.set(!missing && usable.some((entry) => entry.path === cwd));
      });
      void this.runtime.run(
        checkBinding().pipe(Effect.ignore, Effect.repeat(Schedule.spaced('2 seconds'))),
        { signal: abort.signal },
      );
    });
    afterNextRender(() => this.watchScroll());
    afterRenderEffect(() => {
      if (!this.isRestoringScroll || !this.composerLoaded()) return;
      const scroller = this.threadScroller()?.nativeElement;
      const saved = this.tabs.threadPosition(this.sessionId());
      const thread = this.thread();
      if (scroller === undefined || saved === undefined || thread.lastSeq < saved.lastSeq) return;
      this.isRestoringScroll = false;
      scroller.scrollTop = saved.top;
      this.lastScrollTop = scroller.scrollTop;
    });
    this.destroyRef.onDestroy(() => {
      const composer = this.composerInput()?.nativeElement;
      if (composer !== undefined) {
        this.carets.save(this.sessionId(), {
          start: composer.selectionStart ?? composer.value.length,
          end: composer.selectionEnd ?? composer.value.length,
        });
      }
      if (this.lastScrollTop !== undefined && !this.isRestoringScroll) {
        this.tabs.saveThreadPosition(this.sessionId(), {
          top: this.lastScrollTop,
          lastSeq: this.thread().lastSeq,
          showAllUpdates: this.showAllUpdates(),
        });
      }
      // Flush any final keystroke before aborting subscriptions so switching Tabs never drops the last character.
      this.persistDraft();
      this.aborts.abort();
      this.stopTicker();
    });
    this.registerShortcuts();
    const onSelectionChange = () => this.updateSelectionQuote();
    this.document.addEventListener('selectionchange', onSelectionChange);
    this.destroyRef.onDestroy(() => {
      this.document.removeEventListener('selectionchange', onSelectionChange);
    });
    effect(() => {
      if (!this.focused()) this.selectionQuote.set(null);
    });
    this.destroyRef.onDestroy(
      this.toolbar.publish({
        sessionId: this.sessionId,
        worker: this.workerCrumb,
        context: this.toolbarContext,
        actions: this.toolbarActions,
        run: (operation) => this.onSessionOperation(operation),
      }),
    );
    effect(() => {
      this.sessionId();
      this.historyIndex = null;
      this.historyStash = '';
    });
    effect(() => {
      const live = this.live();
      if (live !== null) this.tabs.seedLive(this.sessionId(), live);
    });
    effect(() => {
      if (this.initialFocusDone) return;
      const composer = this.composerInput()?.nativeElement;
      if (composer === undefined) return;
      this.initialFocusDone = true;
      if (this.shouldFocusComposerOnMount(composer)) {
        composer.focus({ preventScroll: true });
      }
    });
    let lastActivation = untracked(() => this.tabs.activations());
    effect(() => {
      const activation = this.tabs.activations();
      if (activation === lastActivation) return;
      lastActivation = activation;
      const composer = this.composerInput()?.nativeElement;
      if (composer !== undefined && this.shouldFocusComposerOnMount(composer)) {
        composer.focus({ preventScroll: true });
      }
    });
    effect(() => {
      if (this.caretApplied || !this.composerLoaded()) return;
      const composer = this.composerInput()?.nativeElement;
      if (composer === undefined) return;
      const expected = this.draft();
      this.caretApplied = true;
      if (this.composerTouched) return;
      if (composer.value !== expected) composer.value = expected;
      const caret = this.carets.consume(this.sessionId());
      const max = composer.value.length;
      if (caret !== null) {
        const start = Math.min(caret.start, max);
        const end = Math.min(caret.end, max);
        composer.setSelectionRange(start, end);
        this.composerCaret.set({ start, end });
      } else if (max > 0) {
        composer.setSelectionRange(max, max);
        this.composerCaret.set({ start: max, end: max });
      }
    });
    effect(() => {
      const count = this.orderedCommands().length;
      this.selectedCommand.update((index) => (index >= count ? Math.max(0, count - 1) : index));
    });
    effect(() => {
      if (this.commandsOpen()) {
        this.fresh();
        this.updateCommandsPlacement();
      }
    });

    effect(() => {
      const pending = this.issueNavigation.pendingDraft();
      if (
        pending === null ||
        pending.panelId !== this.panelId() ||
        pending.issue.projectId !== this.projectId() ||
        !this.isDraft() ||
        !this.composerLoaded()
      )
        return;
      const issue = pending.issue;
      this.issueNavigation.pendingDraft.set(null);
      this.attachedIssues.update((items) => [...items, issue]);
      this.pinAttachedIssue(issue.projectId, issue.key);
      void this.runtime.run(
        DesktopApi.use((api) =>
          api['Session.rename']({
            sessionId: this.sessionId(),
            title: '#' + issue.key + ' · ' + issue.title,
          }),
        ),
      );
    });
    effect(() => {
      const pending = this.terminalsState.pendingDraft();
      if (
        pending === null ||
        pending.panelId !== this.panelId() ||
        !this.isDraft() ||
        !this.composerLoaded()
      )
        return;
      this.terminalsState.pendingDraft.set(null);
      const res = addComposerQuote(this.attachedQuotes(), pending.quote);
      if (res.status === 'added') this.attachedQuotes.set(res.quotes);
    });
    // Consume PR attachments and lazy PR Worktree config queued by Reference in Session / Start Session.
    effect(() => {
      const sid = this.sessionId();
      const pid = this.projectId();
      const focusSeq = this.prState.focusComposerRequested();
      this.prState.pendingAttachmentsBySession();
      this.prState.pendingDraftAttachmentsByProject();
      this.prState.pendingDraftWorktreeByProject();

      const direct = untracked(() => this.prState.consumeAttachmentsForSession(sid));
      const draftAtts =
        this.isDraft() && pid !== null
          ? untracked(() => this.prState.consumeDraftAttachmentsForProject(pid))
          : [];
      for (const att of [...direct, ...draftAtts]) {
        this.attachPrItem(att);
      }

      if (this.isDraft() && pid !== null) {
        const start = untracked(() => this.prState.consumePendingDraftWorktreeForProject(pid));
        if (start !== null) {
          void this.composerStatus()?.configureForPr(start);
        }
      }

      if (focusSeq > 0 || direct.length > 0 || draftAtts.length > 0) {
        const composer = this.composerInput()?.nativeElement;
        if (composer !== undefined && this.focused()) {
          composer.focus({ preventScroll: true });
        }
      }
    });

    effect((onCleanup) => {
      const projectId = this.projectId();
      if (projectId === null) return;
      const controller = new AbortController();
      void this.runtime.run(
        Stream.unwrap(
          DesktopApi.use((api) => Effect.succeed(api['IssueTrackers.changes']({ projectId }))),
        ).pipe(
          Stream.runForEach((state) =>
            Effect.sync(() =>
              untracked(() => {
                const previous = this.issueState();
                this.issueState.set(state);
                if (
                  previous === null &&
                  state.status !== 'unbound' &&
                  state.status !== 'disconnected'
                ) {
                  void this.runtime
                    .run(
                      DesktopApi.use((api) =>
                        api['IssueTrackers.listIssues']({
                          projectId,
                          cacheOnly: true,
                          state: 'all',
                        }),
                      ),
                    )
                    .then((exit) => {
                      if (Exit.isSuccess(exit) && this.projectId() === projectId)
                        this.issueSummaries.set(exit.value);
                    });
                } else if (
                  previous !== null &&
                  this.composerLoaded() &&
                  this.attachedIssues().length > 0 &&
                  state.status !== 'disconnected'
                ) {
                  void this.runtime.run(getComposer(this.sessionId())).then((exit) => {
                    if (Exit.isSuccess(exit)) this.attachedIssues.set(exit.value.issues ?? []);
                  });
                }
              }),
            ),
          ),
        ),
        { signal: controller.signal },
      );
      onCleanup(() => controller.abort());
    });
    effect(() => {
      const token = this.activeIssueMention();
      const projectId = this.projectId();
      if (
        !this.issueMentionOpen() ||
        token === null ||
        projectId === null ||
        !/^\d+$/.test(token.query)
      )
        return;
      if (this.issueSummaries().some((item) => item.key === token.query)) return;
      const key = projectId + ':' + token.query;
      if (this.lastIssueLookup === key || this.issueState()?.status !== 'available') return;
      this.lastIssueLookup = key;
      void this.runtime
        .run(
          DesktopApi.use((api) =>
            api['IssueTrackers.lookupByKey']({ projectId, key: IssueKey.make(token.query) }),
          ),
        )
        .then((exit) => {
          if (Exit.isSuccess(exit) && this.projectId() === projectId)
            this.issueSummaries.update((items) => [
              exit.value,
              ...items.filter((item) => item.key !== exit.value.key),
            ]);
        });
    });
    // On-demand PullRequests.lookupByNumber when typing @#<number>.
    effect(() => {
      const mention = this.activeAtMention();
      const pid = this.projectId();
      if (mention === null || pid === null || !this.prMentionOpen()) return;
      const num = parsePrNumberQuery(mention.query);
      if (num === null) return;
      const state = this.prState.stateForProject(pid);
      if (state?._tag === 'Available' && state.summaries.some((s) => s.ref.number === num)) {
        return;
      }
      const key = `${pid}:${num}`;
      if (this.lastPrLookupKey === key) return;
      this.lastPrLookupKey = key;
      this.prLookupLoading.set(true);
      void this.runtime
        .run(
          DesktopApi.use((api) =>
            api['PullRequests.lookupByNumber']({ projectId: pid, number: num }),
          ),
          { signal: this.aborts.signal },
        )
        .then((exit) => {
          this.prLookupLoading.set(false);
          if (Exit.isSuccess(exit)) {
            this.prLookupSummary.set(exit.value);
          }
        });
    });
    effect(() => {
      const id = this.sessionId();
      const limitation = this.modelsLimitation();
      if (limitation === null) {
        toast.dismiss(`models-limitation:${id}`);
        return;
      }
      if (!this.limitationNotices.markShown(id, limitation)) return;
      toast.info(limitation, {
        id: `models-limitation:${id}`,
        closeButton: true,
        testId: 'models-limitation-toast',
      });
    });
    effect(() => {
      if (this.agentStatus() !== 'needsLogin') {
        this.loggingIn.set(false);
      }
    });
    effect(() => {
      if (!this.running() && !this.compacting()) {
        this.stopAgentConfirm.set(null);
      }
    });
    effect((onCleanup) => {
      if (this.stopAgentConfirm() === null) return;
      const release = this.keymap.pushModal({ onEscape: () => this.dismissStopAgentConfirm() });
      onCleanup(release);
    });
    effect((onCleanup) => {
      if (this.showHandoffPrompt() === null) return;
      const release = this.keymap.pushModal({ onEscape: () => this.dismissHandoffPrompt() });
      onCleanup(release);
    });
    effect(() => {
      this.persistDraft();
    });
    effect(() => {
      if (!this.composerLoaded() || this.composerInput() === undefined) return;
      const id = this.sessionId();
      if (this.composerBridge.pendingFor(id).length === 0) return;
      untracked(() => this.applyBridgeItems(this.composerBridge.consume(id)));
    });
    effect(() => {
      const key = this.freshBoundaryKey();
      if (key === null) {
        this.lastFreshBoundaryKey = null;
        this.pendingFreshBoundaryScroll = false;
        return;
      }
      if (key !== this.lastFreshBoundaryKey) {
        this.lastFreshBoundaryKey = key;
        if (!this.isRestoringScroll) this.pendingFreshBoundaryScroll = true;
      }
    });
    afterRenderEffect(() => {
      const kind = this.freshBoundaryType();
      const scroller = this.threadScroller()?.nativeElement;
      if (kind === null || scroller === undefined) return;
      this.syncFreshBoundarySpace(scroller, kind);
      if (this.pendingFreshBoundaryScroll) {
        this.pendingFreshBoundaryScroll = false;
        this.slideBoundaryToTop(scroller, kind);
        this.awayFromBottom.set(false);
      }
    });
    effect(() => {
      const pending = this.tabs.pendingTurnScroll();
      if (pending === null || pending.sessionId !== this.sessionId()) return;
      if (
        !this.showAllUpdates() &&
        this.thread().messages.some(
          (message) => message.turnId === pending.turnId && this.hiddenUpdateIds().has(message.id),
        )
      ) {
        this.showAllUpdates.set(true);
        return;
      }
      const rows = this.rows();
      const hasTurnTarget =
        rows.some((row) =>
          row.type === 'message'
            ? row.message.turnId === pending.turnId
            : row.type === 'aside'
              ? false
              : row.turnId === pending.turnId,
        ) ||
        (this.running() && this.pendingPermission()?.turnId === pending.turnId);
      if (!hasTurnTarget) return;
      const target = Array.from(
        this.host.nativeElement.querySelectorAll<HTMLElement>('[data-turn-id]'),
      ).find((element) => element.getAttribute('data-turn-id') === pending.turnId);
      if (target !== undefined) {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        this.tabs.clearTurnScroll(pending.sessionId, pending.turnId);
      }
    });
  }

  /** Shows the jump-to-bottom button once the viewport is far above the end. */
  private watchScroll(): void {
    const target = this.threadScroller()?.nativeElement;
    if (target === undefined) return;
    this.scroller = target;
    const update = () => {
      if (!this.isRestoringScroll) this.lastScrollTop = target.scrollTop;
      const kind = this.freshBoundaryType();
      if (kind !== null) this.syncFreshBoundarySpace(target, kind);
      this.awayFromBottom.set(target.scrollHeight - target.scrollTop - target.clientHeight > 400);
      this.updateActiveOutline(target);
      this.updateSelectionQuote();
    };
    target.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(target);
    this.destroyRef.onDestroy(() => {
      target.removeEventListener('scroll', update);
      observer.disconnect();
    });
    update();
  }

  /**
   * Slides the earlier chat up so the Clear or Compact boundary sits at the top of the
   * viewport and the Session feels new. Waits a frame so the spacer below it has its height.
   */
  private slideBoundaryToTop(scroller: HTMLElement, kind: 'cleared' | 'compacted'): void {
    const selector =
      kind === 'cleared' ? '[data-testid="context-divider"]' : '[data-testid="compaction"]';
    requestAnimationFrame(() => {
      const matches = scroller.querySelectorAll<HTMLElement>(selector);
      const boundary = matches[matches.length - 1];
      const top =
        boundary === undefined ? scroller.scrollHeight : Math.max(0, boundary.offsetTop - 16);
      scroller.scrollTo?.({
        top,
        behavior: this.prefersReducedMotion() ? 'auto' : 'smooth',
      });
      this.lastScrollTop = top;
    });
  }

  private prefersReducedMotion(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  private syncFreshBoundarySpace(scroller: HTMLElement, kind: 'cleared' | 'compacted'): void {
    if (scroller.clientHeight <= 0) return;
    const selector =
      kind === 'cleared' ? '[data-testid="context-divider"]' : '[data-testid="compaction"]';
    const matches = scroller.querySelectorAll<HTMLElement>(selector);
    const boundaryEl = matches[matches.length - 1];
    const nextHeight = Math.max(240, scroller.clientHeight - (boundaryEl?.offsetHeight ?? 24) - 32);
    if (this.freshBoundaryHeight() !== nextHeight) {
      this.freshBoundaryHeight.set(nextHeight);
    }
  }

  protected scrollToBottom(): void {
    this.scroller?.scrollTo?.({
      top: this.scroller.scrollHeight,
      behavior: this.prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }

  private persistDraft(): void {
    if (!this.composerLoaded()) return;
    const prs = this.attachedPullRequests();
    const contexts = this.attachedContexts();
    const quotes = this.attachedQuotes();
    const diffComments = this.attachedDiffComments();
    const draft: ComposerDraft = {
      text: this.draft(),
      images: this.images(),
      ...(prs.length > 0 ? { pullRequests: prs } : {}),
      ...(this.attachedIssues().length > 0 ? { issues: this.attachedIssues() } : {}),
      ...(contexts.length > 0 ? { contexts } : {}),
      ...(quotes.length > 0 ? { quotes } : {}),
      ...(diffComments.length > 0 ? { diffComments } : {}),
    };
    if (
      this.lastSaved !== null &&
      draft.text === this.lastSaved.text &&
      draft.images === this.lastSaved.images &&
      JSON.stringify(draft.issues ?? []) === JSON.stringify(this.lastSaved.issues ?? []) &&
      JSON.stringify(draft.contexts ?? []) === JSON.stringify(this.lastSaved.contexts ?? []) &&
      (draft.pullRequests ?? []).length === (this.lastSaved.pullRequests ?? []).length &&
      (draft.pullRequests ?? []).every(
        (p, i) =>
          composerPullRequestAttachmentKey(p) ===
          composerPullRequestAttachmentKey(this.lastSaved?.pullRequests?.[i] ?? p),
      ) &&
      (draft.quotes ?? []).length === (this.lastSaved.quotes ?? []).length &&
      (draft.quotes ?? []).every(
        (q, i) => composerQuoteKey(q) === composerQuoteKey(this.lastSaved?.quotes?.[i] ?? q),
      ) &&
      JSON.stringify(draft.diffComments ?? []) === JSON.stringify(this.lastSaved.diffComments ?? [])
    ) {
      return;
    }
    this.lastSaved = draft;
    void this.runtime.run(setComposer(this.sessionId(), draft));
  }

  ngOnInit(): void {
    const position = this.tabs.threadPosition(this.sessionId());
    if (position !== undefined) {
      this.isRestoringScroll = true;
      this.showAllUpdates.set(position.showAllUpdates);
    }
    void this.loadAgents();
    void this.restoreComposer();
    void this.subscribe();
    void this.refreshProjectFolder();
    const warmTimer = setTimeout(() => {
      if (this.aborts.signal.aborted) return;
      const pid = this.projectId();
      if (pid !== null) this.contextCache.warm(pid, this.sessionId());
    }, 150);
    this.aborts.signal.addEventListener('abort', () => clearTimeout(warmTimer), { once: true });
  }

  private async loadAgents(): Promise<void> {
    const exit = await this.runtime.run(listAgents(), { signal: this.aborts.signal });
    if (this.aborts.signal.aborted) return;
    if (Exit.isSuccess(exit)) {
      this.availableAgents.set(exit.value);
    }
  }

  private async restoreComposer(): Promise<void> {
    const pending = this.pendingWorktreeSend();
    if (pending !== null) {
      this.draft.set(pending.text);
      this.images.set(pending.images);
      this.attachedQuotes.set(pending.quotes);
      this.attachedPastes.set(pending.pastes);
      this.attachedDiffComments.set(pending.diffComments ?? []);
      this.attachedPullRequests.set(pending.pullRequests);
      this.attachedIssues.set(pending.issues);
      this.composerLoaded.set(true);
      return;
    }
    const exit = await this.runtime.run(getComposer(this.sessionId()), {
      signal: this.aborts.signal,
    });
    if (this.aborts.signal.aborted) return;
    if (Exit.isSuccess(exit)) {
      this.lastSaved = exit.value;
      if (
        this.draft() === '' &&
        this.images().length === 0 &&
        this.attachedPullRequests().length === 0 &&
        this.attachedIssues().length === 0 &&
        this.attachedContexts().length === 0 &&
        this.attachedQuotes().length === 0 &&
        this.attachedDiffComments().length === 0
      ) {
        this.attachedIssues.set(exit.value.issues ?? []);
        if (exit.value.text !== '') this.draft.set(exit.value.text);
        if (exit.value.images.length > 0) this.images.set(exit.value.images);
        if (exit.value.pullRequests !== undefined && exit.value.pullRequests.length > 0) {
          this.attachedPullRequests.set(exit.value.pullRequests);
        }
        if (exit.value.contexts !== undefined && exit.value.contexts.length > 0) {
          this.attachedContexts.set(exit.value.contexts);
        }
        if (exit.value.quotes !== undefined && exit.value.quotes.length > 0) {
          this.attachedQuotes.set(exit.value.quotes);
        }
        if (exit.value.diffComments !== undefined && exit.value.diffComments.length > 0) {
          this.attachedDiffComments.set(exit.value.diffComments);
        }
      }
    }
    this.composerLoaded.set(true);
  }

  /** A Message is settled once its Turn is no longer running: its Markdown is parsed once and cached. */
  protected settled(message: ThreadMessage): boolean {
    return this.thread().running !== message.turnId;
  }

  protected onOpenLink(url: string): void {
    void this.runtime.run(openExternal(url), { signal: this.aborts.signal });
  }

  private static readonly EMPTY_DIVIDERS: ReadonlyArray<ThreadDivider> = [];

  private readonly dividersByMessageId = computed<
    ReadonlyMap<MessageId, ReadonlyArray<ThreadDivider>>
  >(() => {
    const { dividers, messages } = this.thread();
    if (dividers.length === 0) return new Map();
    const byId = new Map<MessageId, ThreadDivider[]>();
    for (const divider of dividers) {
      const msg = messages[divider.beforeIndex];
      if (msg === undefined) continue;
      const list = byId.get(msg.id);
      if (list === undefined) {
        byId.set(msg.id, [divider]);
      } else {
        list.push(divider);
      }
    }
    return byId;
  });

  /** Dividers that belong before the Message with `id`, in O(1). */
  protected dividersForMessage(id: MessageId): ReadonlyArray<ThreadDivider> {
    return this.dividersByMessageId().get(id) ?? SessionView.EMPTY_DIVIDERS;
  }

  /** Dividers that belong before the Message at `index`. */
  protected dividersAt(index: number): ReadonlyArray<ThreadDivider> {
    return this.thread().dividers.filter((divider) => divider.beforeIndex === index);
  }

  /** Dividers that belong after the last Message. */
  protected trailingDividers(): ReadonlyArray<ThreadDivider> {
    return this.thread().dividers.filter(
      (divider) => divider.beforeIndex === this.thread().messages.length,
    );
  }

  protected finishedCount(workers: ReadonlyArray<WorkerInfo>): number {
    return workers.filter((worker) => worker.state === 'idle').length;
  }

  protected workersForTurn(turnId: TurnId): ReadonlyArray<WorkerInfo> {
    return (this.thread().live?.workers ?? []).filter((worker) => worker.turnId === turnId);
  }

  protected workForTurn(turnId: TurnId) {
    return turnWork(this.thread(), turnId);
  }

  protected rowIndex(index: number, row: ThreadRow): string {
    switch (row.type) {
      case 'message':
        return `message-${row.message.id}`;
      case 'ticker':
        return `ticker-${row.turnId}`;
      case 'aside':
        return `aside-${row.aside.key}`;
      case 'receipt':
        return `receipt-${row.turnId}`;
      case 'verifyAgain':
        return `verify-again-${row.turnId}`;
      case 'workers':
        return `workers-${row.turnId}`;
      case 'fork':
        return `fork-${row.fork.forkSessionId}`;
      case 'outcome':
        return `outcome-${index}`;
    }
  }

  protected onInput(value: string): void {
    this.composerTouched = true;
    this.historyIndex = null;
    this.historyStash = '';
    const previousQuery = this.activeSlash()?.query ?? null;
    const composer = this.composerInput()?.nativeElement;
    const caret =
      composer !== undefined
        ? {
            start: composer.selectionStart ?? value.length,
            end: composer.selectionEnd ?? composer.selectionStart ?? value.length,
          }
        : { start: value.length, end: value.length };
    const previousPrQuery = this.activeAtMention()?.query ?? null;
    const previousFileQuery = this.activeFileMention()?.query ?? null;
    this.draft.set(value);
    this.composerCaret.set(caret);
    const issueToken = this.activeIssueMention();
    if (issueToken === null) {
      this.issueMentionOpen.set(false);
      this.dismissedIssueMention = false;
    } else if (!this.dismissedIssueMention) {
      if (!this.issueMentionOpen()) this.loadIssues();
      this.issueMentionOpen.set(true);
      this.selectedIssueMention.set(0);
      this.updateCommandsPlacement();
    }
    const atToken = this.activeAtMention();
    if (atToken === null) {
      this.prMentionOpen.set(false);
      this.dismissedPrMention = null;
    } else {
      if (
        this.dismissedPrMention !== null &&
        (this.dismissedPrMention.start !== atToken.start ||
          atToken.query === '' ||
          (!atToken.query.startsWith(this.dismissedPrMention.query) &&
            !this.dismissedPrMention.query.startsWith(atToken.query)))
      ) {
        this.dismissedPrMention = null;
      }
      if (atToken.query !== previousPrQuery) {
        this.selectedPrMention.set(0);
      }
      if (this.dismissedPrMention === null) {
        const wasOpen = this.prMentionOpen();
        this.updateCommandsPlacement();
        this.prMentionOpen.set(true);
        if (!wasOpen) {
          this.atPickerCategory.set('all');
          void this.loadContextCandidates();
        }
      }
    }
    const fileToken = this.activeFileMention();
    if (fileToken === null) {
      this.fileMentionOpen.set(false);
      this.dismissedFileMention = null;
    } else {
      if (
        this.dismissedFileMention !== null &&
        (this.dismissedFileMention.start !== fileToken.start ||
          fileToken.query === '' ||
          (!fileToken.query.startsWith(this.dismissedFileMention.query) &&
            !this.dismissedFileMention.query.startsWith(fileToken.query)))
      ) {
        this.dismissedFileMention = null;
      }
      if (fileToken.query !== previousFileQuery) {
        this.selectedFileMention.set(0);
      }
      if (this.dismissedFileMention === null) {
        this.updateCommandsPlacement();
        this.fileMentionOpen.set(true);
        void this.searchFileMentions(fileToken.query);
      }
    }
    const token = this.activeSlash();
    if (token === null) {
      this.commandsOpen.set(false);
      this.dismissedSlash = null;
      return;
    }
    if (
      this.dismissedSlash !== null &&
      (this.dismissedSlash.start !== token.start ||
        token.query === '' ||
        (!token.query.startsWith(this.dismissedSlash.query) &&
          !this.dismissedSlash.query.startsWith(token.query)))
    ) {
      this.dismissedSlash = null;
    }
    if (token.query !== previousQuery) {
      this.selectedCommand.set(0);
    }
    if (this.dismissedSlash !== null) return;
    if (!this.commandsOpen() && this.commands().length > 0) {
      this.updateCommandsPlacement();
      this.commandsOpen.set(true);
      this.selectedCommand.set(0);
    }
  }

  private updateCommandsPlacement(): void {
    this.commandsPlacement.set(
      choosePopoverPlacement(
        this.composerInput()?.nativeElement,
        this.document.defaultView?.innerHeight ?? 0,
        this.fresh() ? 'down' : 'up',
      ),
    );
  }

  protected syncCaret(): void {
    this.composerTouched = true;
    const composer = this.composerInput()?.nativeElement;
    if (composer === undefined) return;
    const start = composer.selectionStart ?? composer.value.length;
    const end = composer.selectionEnd ?? start;
    this.composerCaret.set({ start, end });
    if (this.commandsOpen() && this.activeSlash() === null) {
      this.commandsOpen.set(false);
      this.dismissedSlash = null;
    }
    if (this.prMentionOpen() && this.activeAtMention() === null) {
      this.prMentionOpen.set(false);
      this.dismissedPrMention = null;
    }
    if (this.fileMentionOpen() && this.activeFileMention() === null) {
      this.fileMentionOpen.set(false);
      this.dismissedFileMention = null;
    }
  }

  protected onKeyup(event: KeyboardEvent): void {
    if (
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      this.syncCaret();
    }
  }

  protected syncComposerBackdropScroll(): void {
    const composer = this.composerInput()?.nativeElement;
    const backdrop = this.composerBackdrop()?.nativeElement;
    if (composer === undefined || backdrop === undefined) return;
    backdrop.scrollTop = composer.scrollTop;
    backdrop.scrollLeft = composer.scrollLeft;
  }

  private dismissCommands(): void {
    this.commandsOpen.set(false);
    const token = this.activeSlash();
    this.dismissedSlash = token === null ? null : { start: token.start, query: token.query };
  }

  private dismissPrMentions(): void {
    this.prMentionOpen.set(false);
    const token = this.activeAtMention();
    this.dismissedPrMention = token === null ? null : { start: token.start, query: token.query };
  }

  protected readonly increment = (value: number): number => value + 1;
  protected configureIssues(): void {
    const projectId = this.projectId();
    if (projectId !== null) this.issueNavigation.configureProject.set(projectId);
  }
  private loadIssues(): void {
    const projectId = this.projectId();
    if (projectId === null) return;
    void this.runtime
      .run(
        DesktopApi.use((api) =>
          api['IssueTrackers.listIssues']({ projectId, cacheOnly: true, state: 'all' }),
        ),
      )
      .then((exit) => {
        if (Exit.isSuccess(exit) && this.projectId() === projectId)
          this.issueSummaries.set(exit.value);
        const state = this.issueState();
        if (
          state?.status === 'available' &&
          (state.cachedAt === undefined || Date.now() - state.cachedAt > 30_000)
        ) {
          void this.runtime
            .run(
              DesktopApi.use((api) =>
                api['IssueTrackers.listIssues']({ projectId, background: true, state: 'all' }),
              ),
            )
            .then((fresh) => {
              if (Exit.isSuccess(fresh) && this.projectId() === projectId)
                this.issueSummaries.update((cached) => [
                  ...fresh.value,
                  ...cached.filter(
                    (item) => !fresh.value.some((freshItem) => freshItem.key === item.key),
                  ),
                ]);
            });
        }
      });
  }
  protected removeIssue(key: string): void {
    this.attachedIssues.update((issues) => issues.filter((issue) => issue.key !== key));
  }
  protected pickIssue(issue: IssueSummary): void {
    const projectId = this.projectId();
    const token = this.activeIssueMention();
    if (projectId === null || token === null) return;
    if (
      !this.attachedIssues().some((item) => item.projectId === projectId && item.key === issue.key)
    ) {
      if (
        this.attachedIssues().length +
          this.attachedPullRequests().length +
          this.attachedContexts().length >=
        MAX_COMPOSER_PULL_REQUESTS
      ) {
        toast.info('You can attach up to 5 references per Message.');
        return;
      }
      this.attachedIssues.update((items) => [
        ...items,
        { projectId, key: issue.key, title: issue.title },
      ]);
    }
    const stripped = stripAtMentionToken(this.draft(), token);
    this.draft.set(stripped.text);
    this.composerCaret.set({ start: stripped.caret, end: stripped.caret });
    this.composerInput()?.nativeElement.setSelectionRange(stripped.caret, stripped.caret);
    this.issueMentionOpen.set(false);
    this.pinAttachedIssue(projectId, issue.key);
  }
  private pinAttachedIssue(projectId: ProjectId, key: IssueSummary['key']): void {
    const draft: ComposerDraft = {
      text: this.draft(),
      images: this.images(),
      pullRequests: this.attachedPullRequests(),
      issues: this.attachedIssues(),
      contexts: this.attachedContexts(),
      quotes: this.attachedQuotes(),
      diffComments: this.attachedDiffComments(),
    };
    void this.runtime.run(
      setComposer(this.sessionId(), draft).pipe(
        Effect.andThen(DesktopApi.use((api) => api['IssueTrackers.getIssue']({ projectId, key }))),
        Effect.ignore,
      ),
    );
  }
  private dismissFileMentions(): void {
    this.fileMentionOpen.set(false);
    const token = this.activeFileMention();
    this.dismissedFileMention = token === null ? null : { start: token.start, query: token.query };
  }

  private applyComposerText(text: string, caret = text.length): void {
    this.draft.set(text);
    const composer = this.composerInput()?.nativeElement;
    if (composer !== undefined) {
      composer.value = text;
      composer.setSelectionRange(caret, caret);
    }
    this.composerCaret.set({ start: caret, end: caret });
  }

  private async searchFileMentions(query: string): Promise<void> {
    const seq = ++this.fileSearchSeq;
    this.fileMentionLoading.set(true);
    const exit = await this.runtime.run(
      DesktopApi.use((api) => api['Files.search']({ sessionId: this.sessionId(), query })),
      { signal: this.aborts.signal },
    );
    if (seq !== this.fileSearchSeq || this.aborts.signal.aborted) return;
    this.fileMentionLoading.set(false);
    if (Exit.isSuccess(exit) && exit.value._tag === 'Matches') {
      const paths = exit.value.paths;
      this.fileMentionResults.set(paths);
      this.selectedFileMention.update((index) => Math.min(index, Math.max(0, paths.length - 1)));
    } else {
      this.fileMentionResults.set([]);
    }
  }

  protected pickFileMention(filePath: string): void {
    const mention = this.activeFileMention();
    if (mention !== null) {
      const replaced = replaceFileMentionToken(this.draft(), mention, filePath);
      this.applyComposerText(replaced.text, replaced.caret);
    }
    this.fileMentionOpen.set(false);
    this.dismissedFileMention = null;
  }

  protected attachPrItem(attachment: ComposerPullRequestAttachment): void {
    if (
      this.attachedIssues().length +
        this.attachedPullRequests().length +
        this.attachedContexts().length >=
      MAX_COMPOSER_PULL_REQUESTS
    ) {
      toast.info('You can attach up to 5 references per Message.');
      return;
    }
    const res = addPrAttachment(this.attachedPullRequests(), attachment);
    if (res.added) {
      this.attachedPullRequests.set(res.list);
    } else if (res.reason === 'limit') {
      toast.info($localize`You can attach up to 5 Pull request references per Message.`);
    }
  }

  protected removeAttachedPr(attachment: ComposerPullRequestAttachment): void {
    const key = composerPullRequestAttachmentKey(attachment);
    this.attachedPullRequests.update((list) => removePrAttachment(list, key));
  }

  protected setAtPickerCategory(category: AtPickerCategory): void {
    this.atPickerCategory.set(category);
    this.selectedPrMention.set(0);
  }

  protected attachContextItem(attachment: ComposerContextAttachment): void {
    const otherCount = this.attachedIssues().length + this.attachedPullRequests().length;
    const res = addContextAttachment(this.attachedContexts(), attachment, otherCount);
    if (res.added) {
      this.attachedContexts.set(res.list);
    } else if (res.reason === 'limit') {
      toast.info($localize`You can attach up to 5 references per Message.`);
    }
  }

  protected removeAttachedContext(attachment: ComposerContextAttachment): void {
    const key = composerContextAttachmentKey(attachment);
    this.attachedContexts.update((list) => removeContextAttachment(list, key));
  }

  protected pickUnifiedAtItem(item: UnifiedAtItem): void {
    if (item.kind === 'pullRequest') {
      this.pickPrMention(item.pr);
      return;
    }
    const mention = this.activeAtMention();
    if (mention !== null) {
      const stripped = stripAtMentionToken(this.draft(), mention);
      this.applyComposerText(stripped.text, stripped.caret);
    }
    this.prMentionOpen.set(false);
    this.dismissedPrMention = null;
    switch (item.kind) {
      case 'session':
        this.attachContextItem({
          _tag: 'session',
          sessionId: item.session.sessionId,
          projectId: item.session.projectId,
          projectName: item.session.projectName,
          title: item.session.title,
          crossProject: item.session.crossProject,
        });
        break;
      case 'git':
        if (item.git.kind === 'branchDiff') {
          this.attachContextItem({
            _tag: 'gitBranchDiff',
            branch: item.git.branch,
            ...(item.git.baseRef === undefined ? {} : { baseRef: item.git.baseRef }),
          });
        } else {
          this.attachContextItem({
            _tag: 'gitCommit',
            sha: item.git.sha,
            shortSha: item.git.shortSha,
            subject: item.git.subject,
          });
        }
        break;
      case 'terminal':
        this.attachContextItem({
          _tag: 'terminal',
          terminalId: item.terminal.terminalId,
          title: item.terminal.title,
        });
        break;
    }
  }

  private loadContextCandidates(): void {
    const pid = this.projectId();
    const sid = this.sessionId();
    const seq = ++this.contextLoadSeq;
    const fallbackBranch = this.composerStatus()?.branch() ?? '';

    // Frame-0 synchronous SWR read so the @ picker renders immediately with zero flicker.
    const cachedSessions = this.contextCache.peekSessions(pid, sid);
    const cachedGit = this.contextCache.peekGit(sid, fallbackBranch);
    const cachedTerminals = this.contextCache.peekTerminals(pid);
    this.sessionCandidates.set(cachedSessions);
    this.gitCandidates.set(cachedGit);
    this.terminalCandidates.set(cachedTerminals);

    const hasAny =
      cachedSessions.length > 0 ||
      cachedGit.length > 0 ||
      cachedTerminals.length > 0 ||
      this.prMentionResults().length > 0;
    this.contextCandidatesLoading.set(!hasAny);

    this.contextCache.refresh({
      projectId: pid,
      sessionId: sid,
      signal: this.aborts.signal,
      onSessions: (items) => {
        if (seq !== this.contextLoadSeq) return;
        this.sessionCandidates.set(items);
        if (items.length > 0) this.contextCandidatesLoading.set(false);
      },
      onGit: (items) => {
        if (seq !== this.contextLoadSeq) return;
        this.gitCandidates.set(items);
        if (items.length > 0) this.contextCandidatesLoading.set(false);
      },
      onTerminals: (items) => {
        if (seq !== this.contextLoadSeq) return;
        this.terminalCandidates.set(items);
        if (items.length > 0) this.contextCandidatesLoading.set(false);
      },
      onAllDone: () => {
        if (seq !== this.contextLoadSeq) return;
        this.contextCandidatesLoading.set(false);
      },
    });
  }

  protected pickPrMention(pr: PullRequestSummary): void {
    const pid = this.projectId();
    if (pid === null) return;
    const mention = this.activeAtMention();
    if (mention !== null) {
      const stripped = stripAtMentionToken(this.draft(), mention);
      this.draft.set(stripped.text);
      const composer = this.composerInput()?.nativeElement;
      if (composer !== undefined) {
        composer.value = stripped.text;
        composer.setSelectionRange(stripped.caret, stripped.caret);
      }
      this.composerCaret.set({ start: stripped.caret, end: stripped.caret });
    }
    this.prMentionOpen.set(false);
    this.dismissedPrMention = null;
    this.attachPrItem({
      kind: 'pullRequest',
      projectId: pid,
      ref: pr.ref,
      title: pr.title,
      state: pr.state,
      headSha: pr.headSha,
      url: pr.url,
    });
  }

  protected issuePartLabel(part: IssuePart): string {
    const key =
      part.binding.kind === 'azure-boards'
        ? `${part.type} ${part.ref.key}`
        : `Issue #${part.ref.key}`;
    return `${key} · ${part.title}`;
  }

  protected queuedIssues(item: QueuedMessage): ReadonlyArray<IssuePart> {
    return item.parts.filter((part): part is IssuePart => part._tag === 'issue');
  }

  protected openIssuePart(part: IssuePart): void {
    void this.runtime.run(
      DesktopApi.use((api) => api['Projects.check']({ id: part.ref.projectId })).pipe(
        Effect.tap((project) =>
          Effect.sync(() => {
            const current = project.settings.issueTracker;
            const saved = part.binding;
            if (
              part.ref.projectId === this.projectId() &&
              current !== undefined &&
              current.kind === saved.kind &&
              current.canonicalPath === saved.canonicalPath &&
              current.scope.opaque === saved.scope.opaque
            ) {
              this.issueNavigation.target.set(part);
              this.issueNavigation.open.set(true);
            } else this.onOpenLink(part.url);
          }),
        ),
        Effect.catch(() => Effect.sync(() => this.onOpenLink(part.url))),
      ),
      { signal: this.aborts.signal },
    );
  }

  protected openPrPart(part: PullRequestPart): void {
    const pid = this.projectId();
    if (pid === null) return;
    this.prState.openPrPage(pid, part.ref.number, {
      ...(part.threadId === undefined ? {} : { threadId: part.threadId }),
      ...(part.checkId === undefined ? {} : { checkId: part.checkId }),
    });
  }

  protected queuedPullRequests(item: QueuedMessage): ReadonlyArray<PullRequestPart> {
    return item.parts.filter((part): part is PullRequestPart => part._tag === 'pullRequest');
  }

  protected queuedQuotes(item: QueuedMessage): ReadonlyArray<QuotePart> {
    return item.parts.filter((part): part is QuotePart => part._tag === 'quote');
  }

  protected isQuoteExpanded(quote: ComposerQuote): boolean {
    return this.expandedQuotes().has(composerQuoteKey(quote));
  }

  protected toggleQuoteExpanded(quote: ComposerQuote): void {
    const key = composerQuoteKey(quote);
    this.expandedQuotes.update((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  protected removeQuote(quote: ComposerQuote): void {
    const key = composerQuoteKey(quote);
    this.attachedQuotes.update((list) => removeComposerQuote(list, key));
    this.expandedQuotes.update((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }

  protected quoteSelection(sel: { readonly text: string; readonly messageId: MessageId }): void {
    const res = addComposerQuote(this.attachedQuotes(), sel);
    if (res.status === 'added') {
      this.attachedQuotes.set(res.quotes);
    } else if (res.status === 'limit') {
      toast.info($localize`You can attach up to 10 quotes per Message.`);
    }
    this.document.defaultView?.getSelection()?.removeAllRanges();
    this.selectionQuote.set(null);
    const composer = this.composerInput()?.nativeElement;
    if (composer !== undefined && !composer.disabled) {
      composer.focus({ preventScroll: true });
    }
  }

  private activeAgentSelection(): AgentSelection | null {
    const scroller = this.threadScroller()?.nativeElement ?? this.host.nativeElement;
    return extractAgentSelection(this.document.defaultView?.getSelection() ?? null, scroller);
  }

  private quoteActiveSelection(): boolean {
    const selection = this.activeAgentSelection();
    if (selection === null) return false;
    this.quoteSelection({ text: selection.text, messageId: selection.messageId });
    return true;
  }

  private updateSelectionQuote(): void {
    if (!this.focused()) {
      this.selectionQuote.set(null);
      return;
    }
    const selection = this.activeAgentSelection();
    if (selection === null) {
      this.selectionQuote.set(null);
      return;
    }
    const scroller = this.threadScroller()?.nativeElement;
    if (scroller !== undefined) {
      const scrollerRect = scroller.getBoundingClientRect();
      if (
        scrollerRect.height > 0 &&
        (selection.rect.bottom < scrollerRect.top || selection.rect.top > scrollerRect.bottom)
      ) {
        this.selectionQuote.set(null);
        return;
      }
    }
    const hostRect = this.host.nativeElement.getBoundingClientRect();
    const pos = computeSelectionPopoverPosition(selection.rect, hostRect, {
      width: 120,
      height: 28,
    });
    this.selectionQuote.set({
      text: selection.text,
      messageId: selection.messageId,
      top: pos.top,
      left: pos.left,
    });
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === '!') this.dismissedIssueMention = false;
    if (this.issueMentionOpen()) {
      const results = this.issueMentionResults();
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        this.selectedIssueMention.update((i) =>
          event.key === 'ArrowDown'
            ? Math.min(i + 1, Math.max(0, results.length - 1))
            : Math.max(i - 1, 0),
        );
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        this.issueMentionOpen.set(false);
        this.dismissedIssueMention = true;
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.isComposing) {
        const selected = results[this.selectedIssueMention()];
        if (selected !== undefined) {
          event.preventDefault();
          this.pickIssue(selected);
          return;
        }
      }
    }
    if (event.key === '@' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      this.dismissedPrMention = null;
    }
    if (this.prMentionOpen()) {
      const results = this.unifiedAtItems();
      switch (event.key) {
        case 'ArrowDown': {
          event.preventDefault();
          this.selectedPrMention.update((index) =>
            Math.min(index + 1, Math.max(0, results.length - 1)),
          );
          return;
        }
        case 'ArrowUp': {
          event.preventDefault();
          this.selectedPrMention.update((index) => Math.max(index - 1, 0));
          return;
        }
        case 'Escape': {
          event.preventDefault();
          this.dismissPrMentions();
          return;
        }
        case 'Enter': {
          if (event.shiftKey || event.isComposing) {
            if (event.shiftKey) this.dismissPrMentions();
            return;
          }
          const selected = results[this.selectedPrMention()];
          if (selected !== undefined) {
            event.preventDefault();
            this.pickUnifiedAtItem(selected);
            return;
          }
          this.dismissPrMentions();
          break;
        }
        case 'Tab': {
          event.preventDefault();
          const selected = results[this.selectedPrMention()];
          if (selected !== undefined) {
            this.pickUnifiedAtItem(selected);
          } else {
            this.dismissPrMentions();
          }
          return;
        }
      }
    }
    if (event.key === '#' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      this.dismissedFileMention = null;
    }
    if (this.fileMentionOpen()) {
      const results = this.fileMentionResults();
      switch (event.key) {
        case 'ArrowDown': {
          event.preventDefault();
          this.selectedFileMention.update((index) =>
            Math.min(index + 1, Math.max(0, results.length - 1)),
          );
          return;
        }
        case 'ArrowUp': {
          event.preventDefault();
          this.selectedFileMention.update((index) => Math.max(index - 1, 0));
          return;
        }
        case 'Escape': {
          event.preventDefault();
          this.dismissFileMentions();
          return;
        }
        case 'Enter': {
          if (event.shiftKey || event.isComposing) {
            if (event.shiftKey) this.dismissFileMentions();
            return;
          }
          const selected = results[this.selectedFileMention()];
          if (selected !== undefined) {
            event.preventDefault();
            this.pickFileMention(selected);
            return;
          }
          this.dismissFileMentions();
          break;
        }
        case 'Tab': {
          event.preventDefault();
          const selected = results[this.selectedFileMention()];
          if (selected !== undefined) {
            this.pickFileMention(selected);
          } else {
            this.dismissFileMentions();
          }
          return;
        }
      }
    }
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      this.dismissedSlash = null;
    }
    if (this.commandsOpen()) {
      const ordered = this.orderedCommands();
      switch (event.key) {
        case 'ArrowDown': {
          event.preventDefault();
          this.selectedCommand.update((index) =>
            Math.min(index + 1, Math.max(0, ordered.length - 1)),
          );
          return;
        }
        case 'ArrowUp': {
          event.preventDefault();
          this.selectedCommand.update((index) => Math.max(index - 1, 0));
          return;
        }
        case 'Enter': {
          if (event.shiftKey || event.isComposing) {
            if (event.shiftKey) this.dismissCommands();
            return;
          }
          const selected = ordered[this.selectedCommand()];
          if (selected !== undefined) {
            event.preventDefault();
            this.pickCommand(selected);
            return;
          }
          // No command matches: dismiss the popup and send the text instead.
          this.dismissCommands();
          break;
        }
        case 'Tab': {
          event.preventDefault();
          const selected = ordered[this.selectedCommand()];
          if (selected !== undefined) {
            this.pickCommand(selected);
          } else {
            this.dismissCommands();
          }
          return;
        }
      }
    }

    if (
      !this.prMentionOpen() &&
      !this.fileMentionOpen() &&
      !this.commandsOpen() &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      const composer = this.composerInput()?.nativeElement;
      const text = this.draft();
      const caretStart = composer?.selectionStart ?? text.length;
      const caretEnd = composer?.selectionEnd ?? caretStart;
      if (event.key === 'ArrowUp') {
        const history = userPromptHistory(this.thread());
        if (history.length > 0) {
          if (this.historyIndex === null && text === '') {
            event.preventDefault();
            this.historyStash = '';
            this.historyIndex = history.length - 1;
            const entry = history[this.historyIndex];
            if (entry !== undefined) this.applyComposerText(entry);
            return;
          }
          if (
            this.historyIndex !== null &&
            this.historyIndex > 0 &&
            !text.slice(0, caretStart).includes('\n')
          ) {
            event.preventDefault();
            this.historyIndex -= 1;
            const entry = history[this.historyIndex];
            if (entry !== undefined) this.applyComposerText(entry);
            return;
          }
        }
      } else if (
        event.key === 'ArrowDown' &&
        this.historyIndex !== null &&
        !text.slice(caretEnd).includes('\n')
      ) {
        event.preventDefault();
        const history = userPromptHistory(this.thread());
        if (this.historyIndex < history.length - 1) {
          this.historyIndex += 1;
          const entry = history[this.historyIndex];
          if (entry !== undefined) this.applyComposerText(entry);
        } else {
          const stash = this.historyStash;
          this.historyIndex = null;
          this.historyStash = '';
          this.applyComposerText(stash);
        }
        return;
      }
    }

    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    if (!this.canSubmit()) return;
    event.preventDefault();
    void this.send();
  }

  protected setModel(value: string | undefined | null): void {
    if (value === undefined || value === null || value === '' || value === this.model()?.value) {
      return;
    }
    if (!this.isDraft() && this.capabilities()?.modelChangePreservesContext === false) {
      if (this.running() || this.compacting() || this.clearing()) {
        toast.error($localize`Finish or cancel the active Turn before changing Model.`);
        return;
      }
      this.openHandoff('modelChange', this.live()?.agentId, value);
      return;
    }
    void this.runOption('model', value);
  }

  protected setEffort(value: unknown): void {
    if (typeof value !== 'string' || value === this.effort()?.value) return;
    void this.runOption('effort', value);
  }

  private async runOption(option: 'model' | 'effort', value: string): Promise<void> {
    const exit = await this.runtime.run(setOption(this.sessionId(), option, value), {
      signal: this.aborts.signal,
    });
    if (Exit.isFailure(exit) && !this.aborts.signal.aborted) {
      toast.error($localize`Could not change the option.`);
    }
  }

  protected async onStartEmptyContext(): Promise<void> {
    if (this.resolvingMemoryLost()) return;
    this.resolvingMemoryLost.set(true);
    const exit = await this.runtime.run(startEmptyContext(this.sessionId()), {
      signal: this.aborts.signal,
    });
    this.resolvingMemoryLost.set(false);
    if (!Exit.isSuccess(exit) && !this.aborts.signal.aborted) {
      toast.error($localize`Could not start with an empty context.`);
    }
  }

  protected async onClear(): Promise<void> {
    if (this.clearing() || this.running() || this.compacting()) return;
    this.commandsOpen.set(false);
    this.clearing.set(true);
    const exit = await this.runtime.run(clearContext(this.sessionId()), {
      signal: this.aborts.signal,
    });
    this.clearing.set(false);
    if (Exit.isSuccess(exit)) {
      this.draft.set('');
      this.composerInput()?.nativeElement.focus({ preventScroll: true });
      return;
    }
    if (!this.aborts.signal.aborted) toast.error($localize`Could not clear the context.`);
  }

  protected async onCompact(): Promise<void> {
    if (this.clearing() || this.running() || this.compacting() || !this.supportsCompaction()) {
      return;
    }
    this.commandsOpen.set(false);
    const previousDraft = this.draft();
    if (previousDraft.trim() === '/compact') this.draft.set('');
    const exit = await this.runtime.run(compactSession(this.sessionId()), {
      signal: this.aborts.signal,
    });
    if (Exit.isSuccess(exit)) {
      this.composerInput()?.nativeElement.focus({ preventScroll: true });
      return;
    }
    if (this.draft() === '' && previousDraft.trim() === '/compact') {
      this.draft.set(previousDraft);
    }
    if (!this.aborts.signal.aborted) toast.error($localize`Could not compact the context.`);
  }

  protected onSessionOperation(operation: SessionOperation): void {
    switch (operation) {
      case 'Compact':
        void this.onCompact();
        return;
      case 'Divide and Conquer':
        this.armWorkflow('divide-and-conquer');
        return;
      case 'Coordinate':
        this.armWorkflow('coordinate');
        return;
      case 'Clear':
        void this.onClear();
        return;
      case 'Switch Agent':
        this.openHandoff('switch');
        return;
      case 'Hand off to Project':
        this.openHandoff('fork', undefined, undefined, true);
        return;
    }
  }

  protected openHandoff(
    kind: HandoffKind,
    targetAgentId?: AgentId,
    targetModel?: string,
    preferOtherProject = false,
  ): void {
    if (this.running() || this.compacting() || this.clearing()) return;
    this.commandsOpen.set(false);
    this.handoffDialog.set({ kind, targetAgentId, targetModel, preferOtherProject });
    void this.loadHandoffAttempts();
  }

  protected async forkSession(): Promise<void> {
    if (this.forking() || this.running() || this.compacting() || this.clearing()) return;
    this.commandsOpen.set(false);
    this.forking.set(true);
    try {
      const id = this.sessionId();
      const prepExit = await this.runtime.run(prepareForkHandoff(id), {
        signal: this.aborts.signal,
      });
      if (this.aborts.signal.aborted) return;
      if (Exit.isFailure(prepExit)) {
        toast.error($localize`Could not fork the Session.`);
        return;
      }
      const prep = prepExit.value;
      const targetAgentId = prep.defaultDestinationAgentId;
      const compat = prep.destinations.find((d) => d.agentId === targetAgentId);
      if (compat === undefined || !compat.canRun || compat.unconfirmedExit !== undefined) {
        toast.error($localize`Could not fork the Session.`);
        return;
      }
      if (compat.modelMismatchNote !== undefined) {
        toast.error(compat.modelMismatchNote);
        return;
      }
      const targetModel = prep.requestedModel ?? compat.resolvedModel;
      const blocked = new Set(compat.blockedImages.map((b) => b.imageId));
      const selectedImageIds = prep.images
        .filter((img) => !blocked.has(img.id))
        .map((img) => img.id);
      const budget = computeHandoffBudget(prep.summary, compat.destinationCapacity);
      const summary = budget.overBudget
        ? `${prep.summary.slice(0, Math.max(1, budget.capTokens * 4 - 1))}…`
        : prep.summary;

      const execExit = await this.runtime.run(
        executeForkHandoff({
          sessionId: id,
          endpoint: prep.endpoint,
          targetAgentId,
          ...(targetModel === undefined ? {} : { targetModel }),
          summary,
          selectedImageIds,
        }),
        { signal: this.aborts.signal },
      );
      if (this.aborts.signal.aborted) return;
      if (Exit.isFailure(execExit)) {
        toast.error($localize`Could not fork the Session.`);
        return;
      }
      const result = execExit.value;
      if (result._tag === 'failed') {
        toast.error(result.attempt.failureReason || $localize`Could not fork the Session.`);
        return;
      }
      if (result.forkSessionId !== undefined) {
        this.tabs.markSessionsChanged();
        const projectId = this.projectId();
        if (projectId !== null) {
          const title = this.live()?.title;
          const currentTitle = title?.user ?? title?.auto;
          const forkTitle =
            currentTitle !== undefined && currentTitle.length > 0
              ? `Fork of ${currentTitle}`
              : null;
          this.tabs.open({ id: result.forkSessionId, projectId, title: forkTitle });
        }
        toast.success($localize`Fork created.`);
      }
    } finally {
      this.forking.set(false);
    }
  }

  protected onHandoffCommitted(result: {
    readonly contextId: string;
    readonly forkSessionId?: SessionId;
    readonly forkProjectId?: ProjectId;
  }): void {
    this.handoffDialog.set(null);
    if (result.forkSessionId !== undefined) {
      this.tabs.markSessionsChanged();
      const currentProjectId = this.projectId();
      const targetProjectId = result.forkProjectId ?? currentProjectId;
      if (targetProjectId !== null) {
        const title = this.live()?.title;
        const currentTitle = title?.user ?? title?.auto;
        const forkTitle =
          currentTitle !== undefined && currentTitle.length > 0 ? `Fork of ${currentTitle}` : null;
        this.tabs.open({ id: result.forkSessionId, projectId: targetProjectId, title: forkTitle });
      }
      const isCrossProject =
        result.forkProjectId !== undefined &&
        currentProjectId !== null &&
        result.forkProjectId !== currentProjectId;
      toast.success(
        isCrossProject ? $localize`Handed off to new Session.` : $localize`Fork created.`,
      );
    }
    this.composerInput()?.nativeElement.focus({ preventScroll: true });
  }

  protected openChanges(): void {
    this.tabs.openChangesPanel(
      this.sessionId(),
      this.paneId() ?? undefined,
      this.projectId() ?? undefined,
    );
  }

  protected openWorkerInGraph(workerSessionId: SessionId): void {
    this.tabs.openWorkersPanel(
      this.sessionId(),
      this.paneId() ?? undefined,
      this.projectId() ?? undefined,
      workerSessionId,
    );
  }

  protected openWorker(id: SessionId, title: string | null): void {
    const projectId = this.projectId();
    if (projectId === null) return;
    this.tabs.openWorkerFromPanel(
      { id, projectId, title },
      [this.sessionId()],
      this.paneId() ?? undefined,
    );
  }

  protected openSession(id: SessionId, title: string | null, projectId: ProjectId): void {
    this.tabs.open({ id, projectId, title });
  }

  protected onOpenForkSource(lineage: ForkLineage): void {
    const projectId = lineage.sourceProjectId ?? this.projectId();
    if (lineage.sourceDeleted || projectId === null) return;
    this.tabs.open({
      id: lineage.sourceSessionId,
      projectId,
      title: lineage.sourceTitle,
    });
    if (lineage.sourceTurnId !== undefined) {
      this.tabs.requestTurnScroll(lineage.sourceSessionId, lineage.sourceTurnId);
    }
  }

  protected onOpenForkTarget(fork: ForkTarget): void {
    const projectId = fork.forkProjectId ?? this.projectId();
    if (projectId === null) return;
    this.tabs.open({
      id: fork.forkSessionId,
      projectId,
      title: fork.forkTitle,
    });
  }

  protected onHandoffAttemptRecorded(attempt: HandoffAttempt): void {
    this.handoffAttempts.update((list) => [attempt, ...list]);
  }

  private async loadHandoffAttempts(): Promise<void> {
    const id = this.sessionId();
    const exit = await this.runtime.run(
      Effect.gen(function* () {
        const api = yield* DesktopApi;
        return yield* api['Session.listHandoffAttempts']({ sessionId: id });
      }),
      { signal: this.aborts.signal },
    );
    if (Exit.isSuccess(exit)) {
      this.handoffAttempts.set(exit.value);
    }
  }

  private armWorkflow(workflow: WorkflowKind): void {
    if (this.sending() || this.running() || this.compacting() || this.clearing()) return;
    this.commandsOpen.set(false);
    this.dismissedSlash = null;
    const current = this.draft();
    const token = this.activeSlash();
    const existingPrefix = this.workflowPrefix()?.[0] ?? '';
    const body =
      token !== null && token.start >= existingPrefix.length
        ? removeSlashToken(current.slice(existingPrefix.length), {
            ...token,
            start: token.start - existingPrefix.length,
            end: token.end - existingPrefix.length,
          })
        : current.slice(existingPrefix.length);
    this.applyComposerText(`/${workflow} ${body.trimStart()}`);
    // The Session actions menu restores focus to its trigger as it closes.
    queueMicrotask(() => {
      if (this.workflowArmed() === workflow) {
        this.composerInput()?.nativeElement.focus({ preventScroll: true });
      }
    });
  }

  protected pickCommand(command: Command): void {
    if (command.owner.kind === 'spence') {
      if (command.name === 'coordinate' || command.name === 'divide-and-conquer') {
        this.armWorkflow(command.name);
        return;
      }
      if (command.name === 'clear') {
        void this.onClear();
        return;
      }
      if (command.name === 'compact' && this.supportsCompaction()) {
        void this.onCompact();
        return;
      }
    }
    const current = this.draft();
    const token = this.activeSlash();
    const replaced =
      token !== null
        ? replaceSlashToken(current, token, command.invocation)
        : {
            text: `${command.invocation} `,
            caret: command.invocation.length + 1,
          };
    this.draft.set(replaced.text);
    this.composerCaret.set({ start: replaced.caret, end: replaced.caret });
    this.commandsOpen.set(false);
    this.dismissedSlash = null;
    const composer = this.composerInput()?.nativeElement;
    if (composer === undefined) return;
    composer.value = replaced.text;
    composer.focus({ preventScroll: true });
    composer.setSelectionRange(replaced.caret, replaced.caret);
  }

  protected onPaste(event: ClipboardEvent): void {
    const data = event.clipboardData;
    if (data === null) return;
    const files: Array<File> = [...data.files];
    if (files.length === 0) {
      for (const item of [...data.items]) {
        if (item.kind !== 'file') continue;
        const file = item.getAsFile();
        if (file !== null) files.push(file);
      }
    }
    // A clipboard with images attaches them; otherwise large plain-text pastes fold into chips.
    if (files.some((file) => file.type.startsWith('image/'))) {
      event.preventDefault();
      void this.attachFiles(files);
      return;
    }
    const plainText = typeof data.getData === 'function' ? data.getData('text/plain') : '';
    if (isLargePaste(plainText) && this.attachedPastes().length < MAX_COMPOSER_PASTES) {
      event.preventDefault();
      const id = `paste-${++this.pasteSeq}`;
      this.attachedPastes.update((list) => [...list, makeComposerPaste(plainText, id)]);
    }
  }

  protected isPasteExpanded(id: string): boolean {
    return this.expandedPastes().has(id);
  }

  protected togglePasteExpanded(id: string): void {
    this.expandedPastes.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected removePaste(id: string): void {
    this.attachedPastes.update((list) => list.filter((entry) => entry.id !== id));
    this.expandedPastes.update((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }

  protected isLongMessage(message: ThreadMessage): boolean {
    return isLargePaste(message.text);
  }

  protected isLongMessageExpanded(id: MessageId): boolean {
    return this.expandedLongMessages().has(id);
  }

  protected toggleLongMessage(id: MessageId): void {
    this.expandedLongMessages.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected copyMessage(message: ThreadMessage): void {
    if (message.text.trim() === '') return;
    void this.document.defaultView?.navigator?.clipboard?.writeText(message.text)?.catch(() => {});
    this.copiedMessageId.set(message.id);
    if (this.copyTimer !== undefined) clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => {
      this.copiedMessageId.set(null);
      this.copyTimer = undefined;
    }, 1500);
  }

  protected dismissContextNudge(): void {
    const scope = this.contextNudgeScope();
    if (scope !== null) {
      persistContextNudgeDismissal(scope);
      this.nudgeDismissalVersion.update((v) => v + 1);
    }
  }

  protected dismissHandoffPrompt(): void {
    const prompt = this.showHandoffPrompt();
    if (prompt !== null) this.dismissedNudgeAtUsed.set(prompt.used);
  }

  protected confirmHandoffPrompt(used: number): void {
    this.dismissedNudgeAtUsed.set(used);
    this.onNudgeHandoff();
  }

  protected onNudgeHandoff(): void {
    if (this.canFork()) {
      void this.forkSession();
      return;
    }
    this.openHandoff('switch');
  }

  protected openFind(): void {
    this.findOpen.set(true);
    queueMicrotask(() => {
      const input = this.threadFindInput()?.nativeElement;
      if (input !== undefined) {
        input.focus({ preventScroll: true });
        input.select();
      }
    });
  }

  protected closeFind(): void {
    this.findOpen.set(false);
    this.findQuery.set('');
    this.findMatchIndex.set(0);
  }

  protected onFindInput(value: string): void {
    this.findQuery.set(value);
    this.findMatchIndex.set(0);
    this.scrollActiveFindMatchIntoView();
  }

  protected onFindKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeFind();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      this.stepFind(event.shiftKey ? -1 : 1);
    }
  }

  protected stepFind(delta: 1 | -1): void {
    const matches = this.findMatches();
    if (matches.length === 0) return;
    this.findMatchIndex.update((idx) => (idx + delta + matches.length) % matches.length);
    this.scrollActiveFindMatchIntoView();
  }

  private scrollActiveFindMatchIntoView(): void {
    const id = this.activeFindMessageId();
    if (id === null) return;
    const el = this.host.nativeElement.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }

  protected onAttachChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    void this.attachFiles(input.files);
    input.value = '';
  }

  protected removeImage(index: number): void {
    this.images.update((images) => images.filter((_, i) => i !== index));
  }

  protected onDragEnter(event: DragEvent): void {
    if (this.draggedQueueId() !== null) return;
    event.preventDefault();
    this.dragCount += 1;
    this.dragging.set(true);
  }

  protected onDragOver(event: DragEvent): void {
    if (this.draggedQueueId() !== null) return;
    event.preventDefault();
  }

  protected onDragLeave(): void {
    if (this.draggedQueueId() !== null) return;
    this.dragCount -= 1;
    if (this.dragCount <= 0) {
      this.dragCount = 0;
      this.dragging.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    if (this.draggedQueueId() !== null) return;
    event.preventDefault();
    this.dragCount = 0;
    this.dragging.set(false);
    void this.attachFiles(event.dataTransfer?.files ?? null);
  }

  private registerShortcuts(): void {
    this.keymap.register({
      binding: { key: 'l', mod: true },
      when: () => this.focused() && this.composerInput() !== undefined,
      run: () => {
        this.composerInput()?.nativeElement.focus();
      },
      destroyRef: this.destroyRef,
    });
    this.keymap.register({
      binding: this.quoteShortcutBinding,
      when: () => this.focused() && this.activeAgentSelection() !== null,
      run: () => this.quoteActiveSelection(),
      destroyRef: this.destroyRef,
    });
    this.keymap.register({
      binding: { key: 'm', mod: true, shift: true },
      when: () => this.focused() && this.controlsTarget() !== null,
      run: () => {
        const target = this.controlsTarget();
        if (target === null) return false;
        target.focus();
        target.click();
        return true;
      },
      destroyRef: this.destroyRef,
    });
    this.keymap.register({
      binding: { key: 'a', mod: true, shift: true },
      when: () =>
        this.focused() &&
        this.live() !== undefined &&
        !this.controlsDisabled() &&
        this.askSupported(),
      run: () => {
        this.onModeChange(this.permissionMode() === 'ask' ? 'auto' : 'ask');
      },
      destroyRef: this.destroyRef,
    });
    for (const index of [0, 1, 2, 3] as const) {
      this.keymap.register({
        binding: { code: `Digit${index + 1}` },
        when: () =>
          this.focused() &&
          this.pendingPermission() !== null &&
          this.sortedOptions()[index] !== undefined,
        run: (event) => {
          if (this.keymap.isMenuOpen() || !this.mayAnswerWithKey(event.target)) return false;
          const option = this.sortedOptions()[index];
          if (option === undefined) return false;
          void this.answer(option.id);
          return true;
        },
        destroyRef: this.destroyRef,
      });
    }
    this.keymap.register({
      binding: { key: 'Enter', mod: true },
      when: () => this.focused() && this.running() && this.composerReady(),
      run: () => {
        void this.submitWhileRunning();
        return true;
      },
      destroyRef: this.destroyRef,
    });
    this.keymap.register({
      binding: { key: 'f', mod: true },
      when: () => this.focused() && !this.fresh(),
      run: () => {
        this.openFind();
        return true;
      },
      destroyRef: this.destroyRef,
    });
    this.keymap.registerEscape({
      layer: 'commands',
      when: () => this.focused() && this.findOpen(),
      run: () => this.closeFind(),
      destroyRef: this.destroyRef,
    });
    this.keymap.registerEscape({
      layer: 'commands',
      when: () => this.focused() && this.commandsOpen(),
      run: () => this.dismissCommands(),
      destroyRef: this.destroyRef,
    });
    this.keymap.registerEscape({
      layer: 'commands',
      when: () => this.focused() && this.fileMentionOpen(),
      run: () => this.dismissFileMentions(),
      destroyRef: this.destroyRef,
    });
    this.keymap.registerEscape({
      layer: 'commands',
      when: () => this.focused() && this.prMentionOpen(),
      run: () => this.dismissPrMentions(),
      destroyRef: this.destroyRef,
    });
    this.keymap.registerEscape({
      layer: 'stopTurn',
      when: () =>
        this.focused() &&
        ((this.running() && this.cancelGrace() === undefined) || this.compacting()),
      run: () => {
        void this.stop();
      },
      destroyRef: this.destroyRef,
    });
    this.keymap.registerFallback({
      run: (event) => this.handleTypeToFocus(event),
      destroyRef: this.destroyRef,
    });
  }

  private shouldFocusComposerOnMount(composer: HTMLTextAreaElement): boolean {
    if (!this.focused() || this.keymap.modalOpen() || this.keymap.isMenuOpen()) return false;
    const active = this.document.activeElement;
    return !(active !== composer && isTextInputTarget(active));
  }

  private handleTypeToFocus(event: KeyboardEvent): boolean {
    if (!this.focused()) return false;
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key.length !== 1) return false;
    if (this.keymap.modalOpen() || this.keymap.isMenuOpen()) return false;
    if (
      this.pendingPermission() !== null &&
      (/^[1-4]$/.test(event.key) || /^Digit[1-4]$/.test(event.code))
    ) {
      return false;
    }

    const composer = this.composerInput()?.nativeElement;
    if (composer === undefined || composer.disabled) return false;

    const target = event.target;
    if (target instanceof HTMLElement) {
      if (isTextInputTarget(target)) return false;
      if (
        target.closest(
          '[data-slot="sidebar"], [data-sidebar="sidebar"], aside, [role="tablist"], [role="menu"]',
        ) !== null
      ) {
        return false;
      }
      if (
        target.closest(
          'button, a, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"]',
        ) !== null
      ) {
        return false;
      }
    }
    if (!this.isFocusInSessionView()) return false;

    composer.focus({ preventScroll: true });
    const start = composer.selectionStart ?? composer.value.length;
    const end = composer.selectionEnd ?? start;
    composer.setRangeText(event.key, start, end, 'end');
    this.onInput(composer.value);
    return true;
  }

  private controlsTarget(): HTMLElement | null {
    const root = this.host.nativeElement;
    return root.querySelector<HTMLElement>('[data-testid="model-picker"]');
  }

  private isFocusInSessionView(): boolean {
    const active = this.document.activeElement;
    return (
      active === null ||
      active === this.document.body ||
      active === this.document.documentElement ||
      this.host.nativeElement.contains(active)
    );
  }

  protected async answer(optionId: string): Promise<void> {
    const pending = this.pendingPermission();
    if (pending === null) return;
    await this.runtime.run(answerPermission(this.sessionId(), pending.requestId, optionId), {
      signal: this.aborts.signal,
    });
  }

  protected async setAgent(value: string | undefined | null): Promise<void> {
    if (
      value === undefined ||
      value === null ||
      value === '' ||
      value === this.activeAgentId() ||
      !isAgentId(value)
    ) {
      return;
    }
    this.changingAgent.set(true);
    const exit = await this.runtime.run(setSessionAgent(this.sessionId(), value), {
      signal: this.aborts.signal,
    });
    this.changingAgent.set(false);
    if (Exit.isFailure(exit) && !this.aborts.signal.aborted) {
      toast.error($localize`Could not change the Agent.`);
    }
  }

  protected onModeChange(value: unknown): void {
    if (!isPermissionMode(value) || value === this.permissionMode()) return;
    if (value === 'ask' && !this.askSupported()) return;
    void this.runtime.run(setPermissionMode(this.sessionId(), value), {
      signal: this.aborts.signal,
    });
  }

  protected readonly canVerifyAgain = computed(
    () =>
      !this.running() &&
      !this.sending() &&
      !this.compacting() &&
      !this.clearing() &&
      !this.folderMissing() &&
      !this.worktreeMissing() &&
      this.deviceAway() === null,
  );

  protected async verifyAgain(originalTurnId: TurnId): Promise<void> {
    if (!this.canVerifyAgain()) return;
    this.sending.set(true);
    const exit = await this.runtime.run(
      sendPrompt(this.sessionId(), [], undefined, originalTurnId),
      {
        signal: this.aborts.signal,
      },
    );
    this.sending.set(false);
    if (Exit.isSuccess(exit)) {
      this.messageSent.emit(this.sessionId());
      return;
    }
    if (!this.aborts.signal.aborted) {
      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      toast.error(
        failure?._tag === 'SessionError'
          ? failure.detail
          : $localize`Could not start verification.`,
      );
    }
  }

  protected async send(): Promise<void> {
    if (this.running()) return this.submitWhileRunning();
    if (!this.canSend()) return;
    this.fileMentionOpen.set(false);
    this.prMentionOpen.set(false);
    const workflow = this.workflowArmed();
    const { text, images, quotes, pastes, diffComments, trimmed, parts } = this.composeParts(
      this.workflowPrefix()?.[0].length ?? 0,
    );
    if (
      images.length === 0 &&
      quotes.length === 0 &&
      pastes.length === 0 &&
      diffComments.length === 0
    ) {
      if (workflow === undefined && trimmed === '/clear') {
        this.commandsOpen.set(false);
        void this.onClear();
        return;
      }
      if (workflow === undefined && trimmed === '/compact' && this.supportsCompaction()) {
        this.commandsOpen.set(false);
        void this.onCompact();
        return;
      }
    }
    const pullRequests = this.attachedPullRequests();
    const issues = this.attachedIssues();
    if (
      workflow !== undefined &&
      parts.length === 0 &&
      pullRequests.length === 0 &&
      issues.length === 0
    ) {
      this.armWorkflow(workflow);
      return;
    }
    const submission = {
      text,
      trimmed,
      images,
      quotes,
      pastes,
      diffComments,
      parts,
      workflow,
      pullRequests,
      issues,
    };
    await this.sendSubmission(submission);
  }

  protected async recoverWorktree(recovery: WorktreeRecovery): Promise<void> {
    const submission = this.pendingWorktreeSend();
    if (submission !== null) await this.sendSubmission(submission, recovery);
  }

  private async sendSubmission(
    submission: ComposerSubmission,
    recovery?: WorktreeRecovery,
  ): Promise<void> {
    const sessionId = this.sessionId();
    const preparation = this.worktreePreparation;
    if (this.sending() || preparation.isActive(sessionId)) return;
    const {
      text,
      trimmed,
      images,
      quotes,
      pastes,
      diffComments,
      parts,
      workflow,
      pullRequests,
      issues,
    } = submission;
    const status = this.composerStatus();
    if (recovery !== undefined && status === undefined) return;

    const contexts = this.attachedContexts();
    const needsPrep =
      status !== undefined && (status.requiresPreparation() || recovery !== undefined);
    this.sending.set(true);
    if (needsPrep && status !== undefined) {
      const prepared = await preparation.run(sessionId, submission, () =>
        status.prepare(trimmed, recovery, this.aborts.signal),
      );
      if (this.aborts.signal.aborted || this.sessionId() !== sessionId) return;
      if (prepared !== true) {
        this.sending.set(false);
        return;
      }
      preparation.consume(sessionId);
    } else {
      this.pendingSend.set({
        text: trimmed,
        images,
        quotes,
        pullRequests,
        issues,
        contexts,
        turnId: null,
      });
      this.consumeDraft(text, images, pullRequests, issues, quotes, pastes, diffComments, contexts);
      this.scrollToBottom();
    }
    const exit = await this.runtime.run(
      sendPrompt(sessionId, parts, workflow, undefined, pullRequests, issues, contexts),
      { signal: this.aborts.signal },
    );
    this.sending.set(false);
    if (Exit.isSuccess(exit)) {
      this.sentTurn = exit.value;
      if (needsPrep) {
        this.consumeDraft(
          text,
          images,
          pullRequests,
          issues,
          quotes,
          pastes,
          diffComments,
          contexts,
        );
      } else {
        this.pendingSend.update((current) =>
          current === null ? null : { ...current, turnId: exit.value },
        );
      }
      this.messageSent.emit(this.sessionId());
      if (this.thread().outcomes.get(exit.value)?._tag === 'failed') {
        this.pendingSend.set(null);
        this.restoreFailedTurn(exit.value);
      }
      return;
    }
    this.pendingSend.set(null);
    if (!needsPrep && this.draft() === '' && this.images().length === 0) {
      this.draft.set(text);
      this.images.set(images);
      this.attachedPullRequests.set(pullRequests);
      this.attachedIssues.set(issues);
      this.attachedContexts.set(contexts);
      this.attachedQuotes.set(quotes);
      this.attachedPastes.set(pastes);
      this.attachedDiffComments.set(diffComments ?? []);
    }
    if (!this.aborts.signal.aborted) {
      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      if (failure?._tag === 'SessionError' && failure.reason === 'MissingWorktree') {
        this.worktreeMissing.set(true);
        toast.error($localize`Could not send the Message.`);
      } else if (failure?._tag === 'SessionError' && failure.reason === 'IssueUnavailable') {
        toast.error(failure.detail, {
          action: { label: $localize`Retry`, onClick: () => void this.send() },
        });
      } else if (
        failure?._tag === 'SessionError' &&
        (this.workflowArmed() !== undefined ||
          failure.reason === 'PullRequestUnavailable' ||
          failure.reason === 'IssueUnavailable' ||
          failure.reason === 'ContextUnavailable')
      ) {
        toast.error(failure.detail);
      } else {
        toast.error($localize`Could not send the Message.`);
      }
    }
  }

  /** The Composer as Message parts: Images first, then Quotes, then its text (including folded pastes and diff comments). */
  private composeParts(prefixLength = 0): {
    readonly text: string;
    readonly images: ReadonlyArray<Attached>;
    readonly quotes: ReadonlyArray<ComposerQuote>;
    readonly pastes: ReadonlyArray<ComposerPaste>;
    readonly diffComments: ReadonlyArray<ComposerDiffComment>;
    readonly trimmed: string;
    readonly parts: ReadonlyArray<MessagePart>;
  } {
    const text = this.draft();
    const images = this.images();
    const quotes = this.attachedQuotes();
    const pastes = this.attachedPastes();
    const diffComments = this.attachedDiffComments();
    const withPastes = buildPromptTextWithPastes(text.slice(prefixLength), pastes);
    const combinedText = buildPromptTextWithDiffComments(withPastes, diffComments);
    const trimmed = combinedText.trim();
    const parts: Array<MessagePart> = [...imageParts(images), ...quoteParts(quotes)];
    if (trimmed !== '') parts.push({ _tag: 'text', text: combinedText });
    return { text, images, quotes, pastes, diffComments, trimmed, parts };
  }

  /** Clears the Composer only if the user did not change it meanwhile. */
  private consumeDraft(
    text: string,
    images: ReadonlyArray<Attached>,
    pullRequests?: ReadonlyArray<ComposerPullRequestAttachment>,
    issues?: ReadonlyArray<IssueRef>,
    quotes?: ReadonlyArray<ComposerQuote>,
    pastes?: ReadonlyArray<ComposerPaste>,
    diffComments?: ReadonlyArray<ComposerDiffComment>,
    contexts?: ReadonlyArray<ComposerContextAttachment>,
  ): void {
    if (
      this.draft() === text &&
      this.images() === images &&
      (pullRequests === undefined || this.attachedPullRequests() === pullRequests) &&
      (issues === undefined || this.attachedIssues() === issues) &&
      (contexts === undefined || this.attachedContexts() === contexts) &&
      (quotes === undefined || this.attachedQuotes() === quotes) &&
      (pastes === undefined || this.attachedPastes() === pastes) &&
      (diffComments === undefined || this.attachedDiffComments() === diffComments)
    ) {
      this.draft.set('');
      this.images.set([]);
      this.attachedPullRequests.set([]);
      this.attachedIssues.set([]);
      this.attachedContexts.set([]);
      this.attachedQuotes.set([]);
      this.expandedQuotes.set(new Set());
      this.attachedPastes.set([]);
      this.expandedPastes.set(new Set());
      this.attachedDiffComments.set([]);
      this.expandedDiffComments.set(new Set());
      this.historyIndex = null;
      this.historyStash = '';
      this.carets.clear(this.sessionId());
    }
  }

  protected async retryLastTurn(): Promise<void> {
    const recovery = this.lastTurnRecovery();
    if (recovery === null || !this.canRetryLastTurn()) return;
    const message = recovery.message;
    const parts: Array<MessagePart> = [
      ...message.images.map((image) => ({
        _tag: 'image' as const,
        mimeType: image.mimeType,
        data: image.data,
      })),
      ...message.quotes.map((quote) => ({
        _tag: 'quote' as const,
        text: quote.text,
        ...(quote.messageId === undefined ? {} : { messageId: quote.messageId }),
      })),
    ];
    if (message.text.trim() !== '') {
      parts.push({ _tag: 'text', text: message.text });
    }
    const pullRequests = this.pullRequestsFromParts(message.pullRequests);
    this.sending.set(true);
    const exit = await this.runtime.run(
      sendPrompt(this.sessionId(), parts, undefined, undefined, pullRequests),
      { signal: this.aborts.signal },
    );
    this.sending.set(false);
    if (Exit.isSuccess(exit)) {
      this.sentTurn = exit.value;
      this.messageSent.emit(this.sessionId());
      if (this.thread().outcomes.get(exit.value)?._tag === 'failed') {
        this.restoreFailedTurn(exit.value);
      }
      return;
    }
    if (!this.aborts.signal.aborted) {
      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      if (failure?._tag === 'SessionError' && failure.reason === 'PullRequestUnavailable') {
        toast.error(failure.detail);
      } else {
        toast.error($localize`Could not send the Message.`);
      }
    }
  }

  protected editAndResendLastTurn(): void {
    const recovery = this.lastTurnRecovery();
    if (recovery === null || !recovery.canEditAndResend || this.sending()) return;
    this.populateComposerFromMessage(recovery.message);
  }

  private populateComposerFromMessage(message: ThreadMessage): void {
    this.historyIndex = null;
    this.historyStash = '';
    this.images.set(
      message.images.map((image) => ({
        name: '',
        mimeType: image.mimeType,
        data: image.data,
      })),
    );
    this.attachedQuotes.set(
      message.quotes.map((quote) => ({
        text: quote.text,
        ...(quote.messageId === undefined ? {} : { messageId: quote.messageId }),
      })),
    );
    this.attachedPullRequests.set(this.pullRequestsFromParts(message.pullRequests));
    this.applyComposerText(message.text);
    this.composerInput()?.nativeElement.focus({ preventScroll: true });
  }

  private userMessageForTurn(turnId: TurnId): ThreadMessage | undefined {
    return this.thread().messages.find(
      (msg) => msg.turnId === turnId && msg.role === 'user' && !msg.steer,
    );
  }

  protected turnHasResponse(turnId: TurnId): boolean {
    return this.thread().messages.some(
      (msg) => msg.turnId === turnId && msg.role === 'agent' && msg.text.trim() !== '',
    );
  }

  protected turnHasUserPrompt(turnId: TurnId): boolean {
    return this.userMessageForTurn(turnId) !== undefined;
  }

  protected turnEditLabel(turnId: TurnId): string {
    const msg = this.userMessageForTurn(turnId);
    if (msg !== undefined && this.canRewindTurn(msg)) {
      return this.editAndRewindLabel;
    }
    return $localize`Edit in composer`;
  }

  protected async copyTurnResponse(turnId: TurnId): Promise<void> {
    const text = this.thread()
      .messages.filter(
        (msg) => msg.turnId === turnId && msg.role === 'agent' && msg.text.trim() !== '',
      )
      .map((msg) => msg.text)
      .join('\n\n');
    if (text === '') return;
    try {
      await navigator.clipboard.writeText(text);
      this.copiedTurnId.set(turnId);
      clearTimeout(this.copyTurnTimer);
      this.copyTurnTimer = setTimeout(() => {
        if (this.copiedTurnId() === turnId) this.copiedTurnId.set(null);
      }, 1500);
    } catch {
      toast.error($localize`Could not copy to clipboard.`);
    }
  }

  protected async resendTurn(turnId: TurnId): Promise<void> {
    if (this.running() || this.sending()) return;
    const message = this.userMessageForTurn(turnId);
    if (message === undefined) return;
    const parts: Array<MessagePart> = [
      ...message.images.map((image) => ({
        _tag: 'image' as const,
        mimeType: image.mimeType,
        data: image.data,
      })),
      ...message.quotes.map((quote) => ({
        _tag: 'quote' as const,
        text: quote.text,
        ...(quote.messageId === undefined ? {} : { messageId: quote.messageId }),
      })),
    ];
    if (message.text.trim() !== '') {
      parts.push({ _tag: 'text', text: message.text });
    }
    const pullRequests = this.pullRequestsFromParts(message.pullRequests);
    this.sending.set(true);
    const exit = await this.runtime.run(
      sendPrompt(this.sessionId(), parts, undefined, undefined, pullRequests),
      { signal: this.aborts.signal },
    );
    this.sending.set(false);
    if (Exit.isSuccess(exit)) {
      this.sentTurn = exit.value;
      this.messageSent.emit(this.sessionId());
      if (this.thread().outcomes.get(exit.value)?._tag === 'failed') {
        this.restoreFailedTurn(exit.value);
      }
      return;
    }
    if (!this.aborts.signal.aborted) {
      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      if (failure?._tag === 'SessionError' && failure.reason === 'PullRequestUnavailable') {
        toast.error(failure.detail);
      } else {
        toast.error($localize`Could not send the Message.`);
      }
    }
  }

  protected editTurn(turnId: TurnId): void {
    if (this.running() || this.sending() || this.rewindBusy()) return;
    const message = this.userMessageForTurn(turnId);
    if (message === undefined) return;
    if (this.canRewindTurn(message)) {
      void this.startRewind(turnId);
      return;
    }
    this.populateComposerFromMessage(message);
  }

  protected canRewindTurn(message: ThreadMessage): boolean {
    if (message.role !== 'user' || message.steer) return false;
    const live = this.live();
    if (live === null) return false;
    if (live.deviceId !== undefined && live.deviceId !== 'local') return false;
    if (live.parentSessionId !== undefined) return false;
    if (
      this.running() ||
      this.sending() ||
      this.clearing() ||
      live.compacting === true ||
      live.handoffRunning === true
    ) {
      return false;
    }
    return this.checkpointByTurn().get(message.turnId)?.available === true;
  }

  protected async refreshCheckpoints(id: SessionId = this.sessionId()): Promise<void> {
    const live = this.live();
    if (live?.deviceId !== undefined && live.deviceId !== 'local') {
      this.checkpoints.set([]);
      return;
    }
    const exit = await this.runtime.run(listSessionCheckpoints(id), {
      signal: this.aborts.signal,
    });
    if (this.sessionId() !== id || this.aborts.signal.aborted) return;
    if (Exit.isSuccess(exit)) {
      this.checkpoints.set(exit.value);
    }
  }

  protected async startRewind(turnId: TurnId): Promise<void> {
    if (this.rewindBusy()) return;
    const id = this.sessionId();
    this.rewindBusy.set(true);
    const exit = await this.runtime.run(prepareSessionRewind(id, turnId), {
      signal: this.aborts.signal,
    });
    this.rewindBusy.set(false);
    if (this.aborts.signal.aborted || this.sessionId() !== id) return;
    if (Exit.isFailure(exit)) {
      toast.error($localize`Could not prepare rewind.`);
      return;
    }
    const result = exit.value;
    if (result._tag === 'Rejected') {
      toast.error(result.detail);
      return;
    }
    this.rewindReview.set({
      turnId: result.turnId,
      token: result.token,
      turnsRemoved: result.turnsRemoved,
      files: result.files,
      commits: result.commits,
      ...(result.branchChange === undefined ? {} : { branchChange: result.branchChange }),
      sharedSessionTitles: result.sharedSessionTitles,
    });
  }

  protected cancelRewind(): void {
    if (this.rewindBusy()) return;
    this.rewindReview.set(null);
  }

  protected async confirmRewind(): Promise<void> {
    const pending = this.rewindReview();
    if (pending === null || this.rewindBusy()) return;
    const id = this.sessionId();
    this.rewindBusy.set(true);
    const exit = await this.runtime.run(executeSessionRewind(id, pending.turnId, pending.token), {
      signal: this.aborts.signal,
    });
    this.rewindBusy.set(false);
    if (this.aborts.signal.aborted || this.sessionId() !== id) return;
    if (Exit.isFailure(exit)) {
      toast.error($localize`Could not rewind this Session.`);
      return;
    }
    const result = exit.value;
    if (result._tag === 'Rejected' || result._tag === 'Failed') {
      toast.error(result.detail);
      this.rewindReview.set(null);
      return;
    }
    this.rewindReview.set(null);
    this.applyRewoundMessageToComposer(result.targetMessageParts);
    void this.refreshCheckpoints(id);
    toast.success($localize`Rewound to earlier Turn`);
  }

  private applyRewoundMessageToComposer(parts: ReadonlyArray<MessagePart>): void {
    this.historyIndex = null;
    this.historyStash = '';
    const text = parts
      .filter(
        (part): part is Extract<MessagePart, { readonly _tag: 'text' }> => part._tag === 'text',
      )
      .map((part) => part.text)
      .join('');
    const images = parts
      .filter(
        (part): part is Extract<MessagePart, { readonly _tag: 'image' }> => part._tag === 'image',
      )
      .map((image) => ({ name: '', mimeType: image.mimeType, data: image.data }));
    const quotes = parts
      .filter(
        (part): part is Extract<MessagePart, { readonly _tag: 'quote' }> => part._tag === 'quote',
      )
      .map((quote) => ({
        text: quote.text,
        ...(quote.messageId === undefined ? {} : { messageId: quote.messageId }),
      }));
    const pullRequests = parts.filter(
      (part): part is PullRequestPart => part._tag === 'pullRequest',
    );
    this.images.set(images);
    this.attachedQuotes.set(quotes);
    this.attachedPullRequests.set(this.pullRequestsFromParts(pullRequests));
    this.applyComposerText(text);
    this.composerInput()?.nativeElement.focus({ preventScroll: true });
  }

  private pullRequestsFromParts(
    parts: ReadonlyArray<PullRequestPart>,
  ): ReadonlyArray<ComposerPullRequestAttachment> {
    const pid = this.projectId();
    if (pid === null) return [];
    return parts.map((part) => ({
      kind: part.kind,
      projectId: pid,
      ref: part.ref,
      title: part.title,
      state: part.state,
      headSha: part.headSha,
      url: part.url,
      ...(part.threadId === undefined ? {} : { threadId: part.threadId }),
      ...(part.path === undefined ? {} : { path: part.path }),
      ...(part.line === undefined ? {} : { line: part.line }),
      ...(part.checkId === undefined ? {} : { checkId: part.checkId }),
      ...(part.checkName === undefined ? {} : { checkName: part.checkName }),
    }));
  }

  /** Sends the Composer the way the send mode says, while a Turn runs. */
  protected submitWhileRunning(): Promise<void> {
    return this.effectiveSendMode() === 'steer' ? this.steerDraft() : this.queueDraft();
  }

  /** Lines the Composer up in the Queue, while a Turn runs. */
  protected async queueDraft(): Promise<void> {
    if (!this.running() || !this.composerReady()) return;
    this.commandsOpen.set(false);
    this.prMentionOpen.set(false);
    this.fileMentionOpen.set(false);
    const { text, images, quotes, pastes, diffComments, parts } = this.composeParts();
    const pullRequests = this.attachedPullRequests();
    const issues = this.attachedIssues();
    const contexts = this.attachedContexts();
    this.sending.set(true);
    const exit = await this.runtime.run(
      enqueueMessage(this.sessionId(), parts, pullRequests, issues, contexts),
      {
        signal: this.aborts.signal,
      },
    );
    this.sending.set(false);
    if (Exit.isSuccess(exit)) {
      this.consumeDraft(text, images, pullRequests, issues, quotes, pastes, diffComments, contexts);
      this.scrollToBottom();
      return;
    }
    if (!this.aborts.signal.aborted) {
      const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      if (failure?._tag === 'SessionError' && failure.reason === 'IssueUnavailable') {
        toast.error(failure.detail, {
          action: { label: $localize`Retry`, onClick: () => void this.queueDraft() },
        });
      } else if (
        failure?._tag === 'SessionError' &&
        (failure.reason === 'PullRequestUnavailable' || failure.reason === 'ContextUnavailable')
      ) {
        toast.error(failure.detail);
      } else {
        toast.error($localize`Could not queue the Message.`);
      }
    }
  }

  /** Steer: cancels the running Turn, waits for it to settle, then sends the Message as the next Turn. */
  protected async steerDraft(): Promise<void> {
    if (!this.running() || !this.composerReady()) return;
    this.commandsOpen.set(false);
    this.prMentionOpen.set(false);
    this.fileMentionOpen.set(false);
    const { text, images, quotes, pastes, diffComments, parts } = this.composeParts();
    const pullRequests = this.attachedPullRequests();
    const issues = this.attachedIssues();
    const contexts = this.attachedContexts();
    this.sending.set(true);
    await this.runtime.run(cancelTurn(this.sessionId()), { signal: this.aborts.signal });
    for (let waited = 0; this.running() && waited < 15_000; waited += 25) {
      if (this.aborts.signal.aborted) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
    const sent = await this.runtime.run(
      sendPrompt(this.sessionId(), parts, undefined, undefined, pullRequests, issues, contexts),
      { signal: this.aborts.signal },
    );
    this.sending.set(false);
    if (Exit.isSuccess(sent)) {
      this.sentTurn = sent.value;
      this.consumeDraft(text, images, pullRequests, issues, quotes, pastes, diffComments, contexts);
      this.messageSent.emit(this.sessionId());
      return;
    }
    if (this.aborts.signal.aborted) return;
    const failure = Option.getOrUndefined(Cause.findErrorOption(sent.cause));
    if (failure?._tag === 'SessionError' && failure.reason === 'IssueUnavailable') {
      toast.error(failure.detail, {
        action: { label: $localize`Retry`, onClick: () => void this.steerDraft() },
      });
    } else if (failure?._tag === 'SessionError' && failure.reason === 'PullRequestUnavailable') {
      toast.error(failure.detail);
    } else {
      toast.error($localize`Could not steer the Turn.`);
    }
  }

  protected queuedText(item: QueuedMessage): string {
    return item.parts.map((part) => (part._tag === 'text' ? part.text : '')).join('');
  }

  protected queuedImages(item: QueuedMessage): ReadonlyArray<ImagePart> {
    return item.parts.filter((part): part is ImagePart => part._tag === 'image');
  }

  protected moveQueued(id: MessageId, delta: number): void {
    const queue = [...this.queue()];
    const index = queue.findIndex((item) => item.id === id);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= queue.length) return;
    const [moved] = queue.splice(index, 1);
    if (moved === undefined) return;
    queue.splice(target, 0, moved);
    void this.saveQueue(queue);
  }

  protected onQueueDragStart(event: DragEvent, id: MessageId): void {
    this.draggedQueueId.set(id);
    if (event.dataTransfer !== null) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', id);
    }
  }

  protected onQueueDragOver(event: DragEvent, id: MessageId): void {
    if (this.draggedQueueId() === null || this.draggedQueueId() === id) return;
    event.preventDefault();
    if (event.dataTransfer !== null) {
      event.dataTransfer.dropEffect = 'move';
    }
    this.dragOverQueueId.set(id);
  }

  protected onQueueDragLeave(id: MessageId): void {
    if (this.dragOverQueueId() === id) {
      this.dragOverQueueId.set(null);
    }
  }

  protected onQueueDrop(event: DragEvent, targetId: MessageId): void {
    const sourceId = this.draggedQueueId();
    this.draggedQueueId.set(null);
    this.dragOverQueueId.set(null);
    if (sourceId === null || sourceId === targetId) return;
    event.preventDefault();
    event.stopPropagation();
    const queue = [...this.queue()];
    const fromIndex = queue.findIndex((item) => item.id === sourceId);
    const toIndex = queue.findIndex((item) => item.id === targetId);
    if (fromIndex === -1 || toIndex === -1) return;
    const [moved] = queue.splice(fromIndex, 1);
    if (moved === undefined) return;
    queue.splice(toIndex, 0, moved);
    void this.saveQueue(queue);
  }

  protected onQueueDragEnd(): void {
    this.draggedQueueId.set(null);
    this.dragOverQueueId.set(null);
  }

  protected removeQueued(id: MessageId): void {
    void this.saveQueue(this.queue().filter((item) => item.id !== id));
  }

  protected isHiddenWorkerMessage(sender: MessageSender): boolean {
    return isHiddenWorkerMessage(sender, this.live()?.parentSessionId);
  }

  private updateActiveOutline(scroller: HTMLElement): void {
    const turns = this.outlineEntries().filter((entry) => entry.kind === 'turn');
    if (turns.length < 2) {
      if (this.activeOutlineMessageId() !== null) this.activeOutlineMessageId.set(null);
      return;
    }
    const lastTurn = turns[turns.length - 1];
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24;
    if (nearBottom && lastTurn !== undefined) {
      if (this.activeOutlineMessageId() !== lastTurn.messageId) {
        this.activeOutlineMessageId.set(lastTurn.messageId);
      }
      return;
    }
    const scrollerRect = scroller.getBoundingClientRect();
    if (scrollerRect.height === 0 && lastTurn !== undefined) {
      if (this.activeOutlineMessageId() !== lastTurn.messageId) {
        this.activeOutlineMessageId.set(lastTurn.messageId);
      }
      return;
    }
    const focalY = scrollerRect.top + scrollerRect.height * 0.35;
    let active: MessageId | null = turns[0]?.messageId ?? null;
    for (const turn of turns) {
      const el = scroller.querySelector<HTMLElement>(`[data-message-id="${turn.messageId}"]`);
      if (el === null) continue;
      if (el.getBoundingClientRect().top <= focalY) {
        active = turn.messageId;
      } else {
        break;
      }
    }
    if (this.activeOutlineMessageId() !== active) {
      this.activeOutlineMessageId.set(active);
    }
  }

  protected jumpToOutline(target: ThreadOutlineTarget): void {
    if (target.kind === 'message') {
      this.activeOutlineMessageId.set(target.messageId);
    }
    const selector =
      target.kind === 'message'
        ? `[data-message-id="${target.messageId}"]`
        : `[data-divider-index="${target.beforeIndex}"]`;
    const el = this.host.nativeElement.querySelector<HTMLElement>(selector);
    if (el === null) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView?.({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    const highlight = ['ring-2', 'ring-ring/60', 'transition-shadow'];
    el.classList.add(...highlight);
    setTimeout(() => {
      el.classList.remove(...highlight);
    }, 1200);
  }

  /** Promotes a queued Message to Steer: removes it from the Queue, cancels the running Turn, and sends it now. */
  protected async promoteQueuedToSteer(item: QueuedMessage): Promise<void> {
    if (!this.running() || this.sending()) return;
    this.sending.set(true);
    const remaining = this.queue().filter((queued) => queued.id !== item.id);
    await this.saveQueue(remaining);
    await this.runtime.run(cancelTurn(this.sessionId()), { signal: this.aborts.signal });
    for (let waited = 0; this.running() && waited < 15_000; waited += 25) {
      if (this.aborts.signal.aborted) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
    const sent = await this.runtime.run(sendPrompt(this.sessionId(), item.parts), {
      signal: this.aborts.signal,
    });
    this.sending.set(false);
    if (Exit.isSuccess(sent)) {
      this.sentTurn = sent.value;
      this.messageSent.emit(this.sessionId());
      return;
    }
    if (this.aborts.signal.aborted) return;
    await this.saveQueue([item, ...this.queue().filter((queued) => queued.id !== item.id)]);
    toast.error($localize`Could not steer the Turn.`);
  }

  protected clearQueued(): void {
    void this.runtime.run(clearSessionQueue(this.sessionId()), { signal: this.aborts.signal });
  }

  protected toggleLiveDiff(turnId: TurnId): void {
    this.liveDiffTurnId.set(turnId);
    this.liveDiffOpen.update((open) => !open);
  }

  protected openDiffForTurn(turnId: TurnId): void {
    this.liveDiffTurnId.set(turnId);
    this.liveDiffOpen.set(true);
  }

  protected onSelectLiveDiffTurn(turnId: TurnId): void {
    this.liveDiffTurnId.set(turnId);
  }

  protected closeLiveDiff(): void {
    this.liveDiffOpen.set(false);
  }

  protected onAddDiffComment(event: DiffCommentAddedEvent): void {
    const id = `dc-${Date.now()}-${++this.diffCommentSeq}`;
    const res = addDiffComment(this.attachedDiffComments(), {
      id,
      path: event.path,
      side: event.submit.anchor.side,
      startLine: event.submit.anchor.startLine,
      endLine: event.submit.anchor.endLine,
      snippet: event.submit.anchor.snippet,
      body: event.submit.body,
      ...(event.turnId === undefined ? {} : { turnId: event.turnId }),
    });
    if (res.status === 'limit') {
      toast.error(
        $localize`You can attach up to ${MAX_COMPOSER_DIFF_COMMENTS} diff comments per Message.`,
      );
      return;
    }
    if (res.status === 'added') {
      this.attachedDiffComments.set(res.comments);
    }
  }

  protected onEditDiffComment(event: DiffPatchCommentEdit): void {
    this.attachedDiffComments.update((list) => updateDiffComment(list, event.id, event.body));
  }

  protected onRemoveDiffComment(id: string): void {
    this.attachedDiffComments.update((list) => removeDiffComment(list, id));
    this.expandedDiffComments.update((set) => {
      if (!set.has(id)) return set;
      const next = new Set(set);
      next.delete(id);
      return next;
    });
  }

  protected clearDiffComments(): void {
    this.attachedDiffComments.set([]);
    this.expandedDiffComments.set(new Set());
  }

  protected isDiffCommentExpanded(id: string): boolean {
    return this.expandedDiffComments().has(id);
  }

  protected toggleDiffCommentExpanded(id: string): void {
    this.expandedDiffComments.update((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected focusComposerForSteer(): void {
    this.composerInput()?.nativeElement.focus({ preventScroll: true });
  }

  protected commitQueuedEdit(item: QueuedMessage, value: string): void {
    if (this.editingQueued() !== item.id) return;
    this.editingQueued.set(null);
    const text = value.trim();
    const keep = item.parts.filter((part) => part._tag !== 'text');
    if (text === '' && keep.length === 0) {
      this.removeQueued(item.id);
      return;
    }
    const parts: ReadonlyArray<MessagePart> = [
      ...(text === '' ? [] : [{ _tag: 'text', text: value } as const]),
      ...keep,
    ];
    void this.saveQueue(
      this.queue().map((queued) => (queued.id === item.id ? { ...queued, parts } : queued)),
    );
  }

  private async saveQueue(queue: ReadonlyArray<QueuedMessage>): Promise<void> {
    const exit = await this.runtime.run(replaceQueue(this.sessionId(), queue), {
      signal: this.aborts.signal,
    });
    if (Exit.isFailure(exit) && !this.aborts.signal.aborted) {
      toast.error($localize`Could not change the Queue.`);
    }
  }

  protected async stop(): Promise<void> {
    await this.runtime.run(cancelTurn(this.sessionId()), { signal: this.aborts.signal });
  }

  protected async onStopAgentClick(): Promise<void> {
    const grace = this.cancelGrace();
    if (grace === undefined || this.stoppingAgent()) return;
    if (grace.otherWorkingCount > 0) {
      this.stopAgentConfirm.set({
        agentName: this.agentName(),
        otherWorkingCount: grace.otherWorkingCount,
      });
      return;
    }
    await this.runStopAgent(false);
  }

  protected dismissStopAgentConfirm(): void {
    this.stopAgentConfirm.set(null);
  }

  protected onStopAgentConfirmStateChange(next: string): void {
    if (next === 'closed') this.dismissStopAgentConfirm();
  }

  protected async confirmStopAgent(): Promise<void> {
    this.stopAgentConfirm.set(null);
    await this.runStopAgent(true);
  }

  private async runStopAgent(force: boolean): Promise<void> {
    if (this.stoppingAgent()) return;
    this.stoppingAgent.set(true);
    const exit = await this.runtime.run(stopAgent(this.sessionId(), force ? true : undefined), {
      signal: this.aborts.signal,
    });
    this.stoppingAgent.set(false);
    if (Exit.isSuccess(exit)) {
      if (exit.value._tag === 'confirmRequired') {
        this.stopAgentConfirm.set({
          agentName: exit.value.agentName,
          otherWorkingCount: exit.value.otherWorkingCount,
        });
      }
      return;
    }
    if (this.aborts.signal.aborted) return;
    const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (
      failure !== undefined &&
      failure._tag === 'SessionError' &&
      failure.reason === 'ExitUnconfirmed'
    ) {
      toast.error(failure.detail);
    } else {
      toast.error($localize`Could not stop the Agent.`);
    }
  }

  protected async onRetryAgent(): Promise<void> {
    const exit = await this.runtime.run(retryAgent(this.sessionId()), {
      signal: this.aborts.signal,
    });
    if (Exit.isSuccess(exit) || this.aborts.signal.aborted) return;
    const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    if (
      failure !== undefined &&
      failure._tag === 'SessionError' &&
      failure.reason === 'ExitUnconfirmed'
    ) {
      toast.error(failure.detail);
    }
  }

  protected async onLoginAgent(): Promise<void> {
    if (this.loggingIn()) return;
    this.loginAborts = new AbortController();
    const signal = AbortSignal.any([this.aborts.signal, this.loginAborts.signal]);
    this.loggingIn.set(true);
    const exit = await this.runtime.run(loginAgent(this.sessionId()), { signal });
    this.loggingIn.set(false);
    this.loginAborts = null;
    if (!Exit.isSuccess(exit) && !signal.aborted) {
      toast.error($localize`Log in did not finish.`);
    }
  }

  protected onCancelLogin(): void {
    this.loginAborts?.abort();
    this.loginAborts = null;
    this.loggingIn.set(false);
  }

  protected async onOpenAgentLog(): Promise<void> {
    await this.runtime.run(openAgentLog(this.sessionId()), { signal: this.aborts.signal });
  }

  protected startReplacementSession(): void {
    const projectId = this.projectId();
    if (projectId !== null) this.tabs.newTab(projectId, this.deviceScope?.device());
  }

  protected async onLocateProject(): Promise<void> {
    const projectId = this.projectId();
    if (projectId === null) return;
    const exit = await this.runtime.run(locateProject(projectId), { signal: this.aborts.signal });
    if (Exit.isSuccess(exit) && exit.value !== null) {
      this.projectFolderMissing.set(exit.value.folderMissing);
    }
  }

  private async refreshProjectFolder(): Promise<void> {
    const projectId = this.projectId();
    if (projectId === null) return;
    const exit = await this.runtime.run(checkProject(projectId), { signal: this.aborts.signal });
    if (Exit.isSuccess(exit)) {
      this.projectFolderMissing.set(exit.value.folderMissing);
    }
  }

  private async attachFiles(files: FileList | ReadonlyArray<File> | null): Promise<void> {
    if (files === null) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    const candidates = await Promise.all(list.map((file) => readCandidate(file)));
    const { accepted, refusals } = admitImages(this.images().length, candidates, this.gate());
    if (accepted.length > 0) {
      this.images.update((images) => [...images, ...accepted]);
    }
    const name = this.agentName();
    for (const refusal of refusals) {
      toast.error(refusalToast(refusal, name));
    }
  }

  private applyBridgeItems(items: ReadonlyArray<ComposerBridgeItem>): void {
    if (items.length === 0) return;
    let shouldFocus = false;

    const imageCandidates: Array<Candidate> = items
      .filter(
        (item): item is { readonly kind: 'image'; readonly image: ComposerImageAttachment } =>
          item.kind === 'image',
      )
      .map(({ image }) => ({
        ...image,
        size: imageHeaderSize(image.data),
      }));

    if (imageCandidates.length > 0) {
      const { accepted, refusals } = admitImages(
        this.images().length,
        imageCandidates,
        this.gate(),
      );
      if (accepted.length > 0) {
        this.images.update((images) => [...images, ...accepted]);
        shouldFocus = true;
      }
      const name = this.agentName();
      for (const refusal of refusals) {
        toast.error(refusalToast(refusal, name));
      }
    }

    const snippets = items
      .filter(
        (item): item is { readonly kind: 'text'; readonly text: string } => item.kind === 'text',
      )
      .map((item) => item.text);

    if (snippets.length > 0) {
      const combined = snippets.join('\n\n');
      const current = this.draft();
      const next =
        current === ''
          ? combined
          : current.endsWith('\n\n')
            ? `${current}${combined}`
            : current.endsWith('\n')
              ? `${current}\n${combined}`
              : `${current}\n\n${combined}`;
      this.onInput(next);
      const composer = this.composerInput()?.nativeElement;
      if (composer !== undefined) {
        composer.value = next;
        composer.setSelectionRange(next.length, next.length);
      }
      shouldFocus = true;
    }

    if (shouldFocus) {
      const composer = this.composerInput()?.nativeElement;
      if (composer !== undefined && !composer.disabled) {
        composer.focus({ preventScroll: true });
      }
    }
  }

  private gate() {
    const live = this.thread().live;
    return {
      limits: live?.imageLimits ?? null,
      canAttach:
        this.workflowArmed() !== undefined ||
        live === null ||
        live.agentStatus !== 'ready' ||
        live.canAttachImages,
    };
  }

  private restoreFailedTurn(turnId: Thread['messages'][number]['turnId']): void {
    if (this.draft() !== '' || this.images().length > 0 || this.attachedQuotes().length > 0) return;
    const failedMessage = [...this.thread().messages]
      .reverse()
      .find((message) => message.turnId === turnId && message.role === 'user');
    if (failedMessage === undefined) return;
    this.draft.set(failedMessage.text);
    this.images.set(
      failedMessage.images.map((image) => ({
        name: '',
        mimeType: image.mimeType,
        data: image.data,
      })),
    );
    if (failedMessage.quotes.length > 0) {
      this.attachedQuotes.set(
        failedMessage.quotes.map((quote) => ({
          text: quote.text,
          ...(quote.messageId === undefined ? {} : { messageId: quote.messageId }),
        })),
      );
    }
  }

  protected async onRetryDevice(): Promise<void> {
    const device = this.deviceScope?.device();
    if (device === undefined || this.retryingDevice()) return;
    this.retryingDevice.set(true);
    try {
      await this.remoteDevices.retry(device);
    } finally {
      this.retryingDevice.set(false);
    }
  }

  private pendingStreamItems: Array<SessionStreamItem> = [];
  private streamFlushScheduled = false;

  private flushPendingStreamItems(): void {
    this.streamFlushScheduled = false;
    if (this.pendingStreamItems.length === 0 || this.aborts.signal.aborted) {
      this.pendingStreamItems = [];
      return;
    }
    const batch = this.pendingStreamItems;
    this.pendingStreamItems = [];
    this.thread.update((thread) => foldThreadBatch(thread, batch));
    this.updateTicker(this.thread().running !== null);
  }

  private async subscribe(): Promise<void> {
    this.rewindReview.set(null);
    this.checkpoints.set([]);
    void this.refreshCheckpoints(this.sessionId());
    const isStreamDelta = (item: SessionStreamItem): boolean =>
      item._tag === 'Transcript' &&
      (item.event.item._tag === 'MessageDelta' ||
        item.event.item._tag === 'ThoughtDelta' ||
        item.event.item._tag === 'StepDelta');

    const exit = await this.runtime.run(
      follow(
        this.sessionId(),
        () => {
          const pending = this.pendingStreamItems;
          for (let i = pending.length - 1; i >= 0; i--) {
            const candidate = pending[i];
            if (candidate?._tag === 'Transcript') return candidate.event.seq;
          }
          return this.thread().lastSeq;
        },
        (item) => {
          this.following.set('following');
          if (isStreamDelta(item)) {
            this.pendingStreamItems.push(item);
            if (!this.streamFlushScheduled) {
              this.streamFlushScheduled = true;
              queueMicrotask(() => this.flushPendingStreamItems());
            }
            return;
          }
          if (item._tag === 'Live') {
            this.tabs.applyLive(this.sessionId(), item.state);
            if (item.state.runningTurn !== undefined) {
              this.sentTurn = item.state.runningTurn;
            }
          }
          const batch =
            this.pendingStreamItems.length > 0 ? [...this.pendingStreamItems, item] : [item];
          this.pendingStreamItems = [];
          this.streamFlushScheduled = false;
          const previousSeq = this.thread().lastSeq;
          this.thread.update((thread) => foldThreadBatch(thread, batch));
          if (item._tag === 'TranscriptReset') {
            void this.refreshCheckpoints(this.sessionId());
          }
          if (
            item._tag === 'Transcript' &&
            item.event.seq > previousSeq &&
            item.event.item._tag === 'TurnStarted'
          ) {
            void this.refreshCheckpoints(this.sessionId());
          }
          if (
            item._tag === 'Transcript' &&
            item.event.seq > previousSeq &&
            item.event.item._tag === 'TurnEnded'
          ) {
            void this.refreshCheckpoints(this.sessionId());
            const outcome = item.event.item.outcome;
            if (this.sentTurn === item.event.item.turnId) {
              if (outcome._tag === 'failed') this.restoreFailedTurn(item.event.item.turnId);
              this.sentTurn = null;
            }
          }
          this.updateTicker(this.thread().running !== null);
        },
      ),
      { signal: this.aborts.signal },
    );
    this.flushPendingStreamItems();
    if (Exit.isFailure(exit) && !this.aborts.signal.aborted) {
      this.following.set('failed');
      if (sessionGone(exit.cause)) this.gone.emit();
    }
  }

  private updateTicker(running: boolean): void {
    if (running) {
      if (this.ticker === undefined) {
        this.now.set(Date.now());
        this.ticker = setInterval(() => this.now.set(Date.now()), TICKER_INTERVAL_MS);
      }
    } else {
      this.stopTicker();
    }
  }

  private stopTicker(): void {
    if (this.ticker !== undefined) {
      clearInterval(this.ticker);
      this.ticker = undefined;
    }
  }

  private mayAnswerWithKey(target: EventTarget | null): boolean {
    if (target === null) return true;
    const composer = this.composerInput()?.nativeElement;
    if (composer === undefined) return false;
    if (target === composer) return composer.value === '';
    if (isTextInputTarget(target)) return false;
    return true;
  }
}
