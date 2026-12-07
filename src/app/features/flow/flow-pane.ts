import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import {
  FlowContextHairline,
  FlowTimeline,
  FlowTimelineSkeleton,
  type FlowTimelineFocusRequest,
} from '@ui/flow-timeline';
import { Cause, Effect, Option, Predicate, Schedule, Stream } from 'effect';
import {
  PermissionRequestId,
  type ContextUsage,
  type SessionError,
  type SessionId,
  type StepId,
} from '../../../shared/sessions/sessions.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { FlowPaneState, STEP_DETAILS_VIEW } from '../../core/flow-pane';
import { Keymap } from '../../core/keymap';
import { Tabs } from '../../core/tabs';
import {
  applySessionFlowEvent,
  emptySessionFlow,
  toTimelinePills,
  type SessionFlowState,
} from './session-flow-model';
import {
  applyTurnFlowEvent,
  buildTurnFlowPills,
  emptyTurnFlowState,
  type TurnFlowState,
} from './turn-flow-model';

const RESUBSCRIBE_AFTER = '500 millis';
const SKELETON_DELAY_MS = 150;

const isSessionError = Predicate.isTagged('SessionError');

const findSessionError = (cause: Cause.Cause<unknown>): SessionError | null => {
  const err = Cause.findErrorOption(cause);
  if (Option.isSome(err) && isSessionError(err.value)) {
    return err.value as SessionError;
  }
  return null;
};

const formatTokens = (count: number): string => {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`;
  return String(count);
};

const describeContextUsage = (
  usage: ContextUsage | null,
): { readonly label: string; readonly ratio: number | null } => {
  if (usage === null || usage._tag === 'unavailable') {
    return { label: $localize`Context unavailable`, ratio: null };
  }
  switch (usage._tag) {
    case 'reported': {
      const pct = usage.capacity > 0 ? Math.round((usage.used / usage.capacity) * 100) : 0;
      return {
        label: `${formatTokens(usage.used)} / ${formatTokens(usage.capacity)} (${pct}%)`,
        ratio: usage.capacity > 0 ? usage.used / usage.capacity : null,
      };
    }
    case 'countOnly':
      return { label: `${formatTokens(usage.used)} tokens`, ratio: null };
    case 'historical': {
      if (usage.capacity !== undefined && usage.capacity > 0) {
        const pct = Math.round((usage.used / usage.capacity) * 100);
        return {
          label: `${formatTokens(usage.used)} / ${formatTokens(usage.capacity)} (${pct}%)`,
          ratio: usage.used / usage.capacity,
        };
      }
      return { label: `${formatTokens(usage.used)} tokens`, ratio: null };
    }
    case 'waiting':
      return { label: $localize`Measuring context…`, ratio: null };
  }
};

/**
 * Right-hand **Flow** side pane displaying **Session flow** and **Turn flow**
 * derived purely from `Session.events`.
 */
@Component({
  selector: 'app-flow-pane',
  imports: [
    NgComponentOutlet,
    FlowTimeline,
    FlowContextHairline,
    FlowTimelineSkeleton,
    HlmButtonImports,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <header
      class="border-border/60 flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3"
      data-testid="flow-pane-header"
    >
      <div class="flex min-w-0 items-center gap-1.5">
        @if (selectedTurnId() !== null) {
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="sm"
            class="text-muted-foreground -ml-1.5 h-6 px-1.5 text-xs font-normal"
            data-testid="flow-back-to-session"
            (click)="backToSession()"
            i18n
          >
            ← Session
          </button>
          <span class="text-muted-foreground text-xs" aria-hidden="true">·</span>
          <span class="truncate text-xs font-medium" data-testid="flow-turn-title">
            {{ selectedTurnTitle() }}
          </span>
        } @else {
          <span class="text-xs font-medium" i18n>Flow</span>
          <span class="text-muted-foreground text-xs" aria-hidden="true">·</span>
          <span class="text-muted-foreground truncate text-xs" i18n>Session</span>
        }
      </div>
      <div class="flex items-center gap-1">
        @if (selectedTurnId() !== null) {
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="sm"
            class="text-muted-foreground h-6 px-2 text-xs font-normal"
            data-testid="flow-turn-jump-to-thread"
            (click)="jumpToSelectedTurn()"
            i18n
          >
            Jump to Thread
          </button>
        }
        @if (showFollowLivePill()) {
          <button
            hlmBtn
            type="button"
            variant="outline"
            size="sm"
            class="h-6 px-2 text-xs font-normal"
            data-testid="flow-follow-live"
            (click)="resumeFollowLive()"
            i18n
          >
            Follow live
          </button>
        }
        @if (canSwitchToBrowser()) {
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="sm"
            class="text-muted-foreground h-6 px-2 text-xs font-normal"
            data-testid="flow-switch-browser"
            (click)="switchToBrowser()"
            i18n
          >
            Browser
          </button>
        }
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground size-6"
          aria-label="Close Flow"
          i18n-aria-label
          data-testid="flow-pane-close"
          (click)="close()"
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
    </header>

    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      @if (errorReason(); as reason) {
        <div
          class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
          data-testid="flow-error"
        >
          <p class="text-muted-foreground text-xs">
            @if (reason === 'offline') {
              <ng-container i18n>Remote device offline</ng-container>
            } @else {
              <ng-container i18n>Could not load Flow.</ng-container>
            }
          </p>
          <button
            type="button"
            hlmBtn
            variant="outline"
            size="sm"
            class="h-7 px-2.5 text-xs"
            data-testid="flow-retry"
            (click)="onRetry()"
            i18n
          >
            Retry
          </button>
        </div>
      } @else if (!state().hasSnapshot) {
        @if (showSkeleton()) {
          <app-flow-timeline-skeleton />
        }
      } @else if (selectedTurnId() !== null) {
        @if (turnTimelinePills().length === 0) {
          <div
            class="text-muted-foreground flex flex-1 flex-col items-center justify-center px-6 text-center text-xs"
            data-testid="flow-turn-empty-state"
          >
            <p class="text-foreground/80 font-medium" i18n>No steps yet</p>
            <p class="mt-1 max-w-56" i18n>
              Steps, thoughts, and workers for this Turn will appear here.
            </p>
          </div>
        } @else {
          <app-flow-timeline
            [pills]="turnTimelinePills()"
            [dividers]="[]"
            [nowMs]="nowMs()"
            [live]="isSelectedTurnRunning()"
            [followLive]="followLive()"
            [focusRequest]="timelineFocusRequest()"
            (pillClicked)="onTurnPillClick($event)"
            (gateClicked)="onPermissionGateClick($event)"
            (userPanned)="onUserPanned()"
            (backRequested)="backToSession()"
          />
        }

        @if (inspectedStep(); as step) {
          <section
            class="border-border/60 bg-background flex max-h-64 shrink-0 flex-col border-t"
            data-testid="flow-step-inspector"
          >
            <div
              class="border-border/60 flex h-8 shrink-0 items-center justify-between gap-2 border-b px-3"
            >
              <span class="truncate text-xs font-medium" data-testid="flow-step-inspector-title">
                {{ step.title || step.kind }}
              </span>
              <div class="flex items-center gap-1">
                <button
                  hlmBtn
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="text-muted-foreground h-6 px-2 text-xs font-normal"
                  data-testid="flow-step-jump-to-thread"
                  (click)="jumpToSelectedTurn()"
                  i18n
                >
                  Jump to Thread
                </button>
                <button
                  hlmBtn
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  class="text-muted-foreground size-6"
                  aria-label="Close Step inspector"
                  i18n-aria-label
                  data-testid="flow-step-inspector-close"
                  (click)="closeInspector()"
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
            <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              @if (stepDetailsView) {
                <ng-container *ngComponentOutlet="stepDetailsView; inputs: inspectedStepInputs()" />
              }
            </div>
          </section>
        }
      } @else if (pills().length === 0) {
        <div
          class="text-muted-foreground flex flex-1 flex-col items-center justify-center px-6 text-center text-xs"
          data-testid="flow-empty-state"
        >
          <p class="text-foreground/80 font-medium" i18n>No Turns yet</p>
          <p class="mt-1 max-w-56" i18n>
            Send a message to see this Session’s timeline appear here.
          </p>
        </div>
      } @else {
        <app-flow-timeline
          [pills]="pills()"
          [dividers]="state().dividers"
          [nowMs]="nowMs()"
          [live]="isRunning()"
          [focusRequest]="timelineFocusRequest()"
          (pillClicked)="onSessionPillClick($event)"
          (rewindClicked)="onRewindClick($event)"
          (jumpClicked)="onJumpToThread($event)"
        />
      }
    </div>

    <footer
      class="border-border/60 flex shrink-0 flex-col gap-1.5 border-t px-3 py-2"
      data-testid="flow-context-strip"
    >
      <div class="flex items-center justify-between gap-2 text-[11px]">
        <span class="text-muted-foreground" i18n>Context</span>
        <span class="text-foreground/80 font-mono text-[10px] tabular-nums">
          {{ contextSummary().label }}
        </span>
      </div>
      <app-flow-context-hairline [usedRatio]="contextSummary().ratio" />
    </footer>
  `,
})
export class FlowPane {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly runtime = inject(EffectRuntime);
  private readonly flowPane = inject(FlowPaneState);
  private readonly keymap = inject(Keymap);
  private readonly tabs = inject(Tabs);
  protected readonly stepDetailsView = inject(STEP_DETAILS_VIEW);

  readonly sessionId = input.required<SessionId>();
  readonly canSwitchToBrowser = input<boolean>(true);

  protected readonly state = signal<SessionFlowState>(emptySessionFlow);
  protected readonly turnState = signal<TurnFlowState>(emptyTurnFlowState);
  protected readonly showSkeleton = signal(false);
  protected readonly errorReason = signal<'offline' | 'error' | null>(null);
  protected readonly nowMs = signal(Date.now());
  protected readonly expandedGroupIds = signal<ReadonlySet<string>>(new Set());
  protected readonly inspectedStepId = signal<StepId | null>(null);
  private readonly retryTick = signal(0);

  protected readonly selectedTurnId = computed(() =>
    this.flowPane.selectedTurnId(this.sessionId()),
  );
  protected readonly followLive = computed(() => this.flowPane.isFollowLive(this.sessionId()));

  protected readonly pills = computed(() =>
    toTimelinePills(this.state().turns, this.state().workers, this.state().forks),
  );
  protected readonly isRunning = computed(() =>
    this.state().turns.some((turn) => turn.endedAt === null),
  );

  protected readonly selectedTurn = computed(() => {
    const turnId = this.selectedTurnId();
    if (turnId === null) return null;
    return this.state().turns.find((t) => t.turnId === turnId) ?? null;
  });

  protected readonly selectedTurnTitle = computed(() => {
    const turn = this.selectedTurn();
    if (turn === null) return $localize`Turn`;
    return turn.label;
  });

  protected readonly isSelectedTurnRunning = computed(() => {
    const turn = this.selectedTurn();
    return turn !== null && turn.endedAt === null;
  });

  protected readonly showFollowLivePill = computed(
    () => this.selectedTurnId() !== null && this.isSelectedTurnRunning() && !this.followLive(),
  );

  protected readonly builtTurnFlow = computed(() => {
    const turnId = this.selectedTurnId();
    if (turnId === null) return null;
    return buildTurnFlowPills(this.turnState(), turnId, {
      nowMs: this.nowMs(),
      expandedGroupIds: this.expandedGroupIds(),
      selectedStepId: this.inspectedStepId(),
    });
  });

  protected readonly turnTimelinePills = computed(
    () => this.builtTurnFlow()?.pills.map((entry) => entry.pill) ?? [],
  );

  protected readonly inspectedStep = computed(() => {
    const stepId = this.inspectedStepId();
    if (stepId === null) return null;
    return this.builtTurnFlow()?.stepsById.get(stepId) ?? null;
  });

  protected readonly inspectedStepInputs = computed(() => {
    const step = this.inspectedStep();
    if (step === null) return {};
    return {
      step,
      prefix: 'receipt-step' as const,
      live: step.status === 'running' || step.status === 'pending',
    };
  });

  protected readonly contextSummary = computed(() =>
    describeContextUsage(this.state().contextUsage),
  );

  protected readonly timelineFocusRequest = computed((): FlowTimelineFocusRequest | null => {
    const req = this.flowPane.flowFocusRequest();
    if (req === null || req.sessionId !== this.sessionId()) return null;
    return { pillId: req.pillId, seq: req.seq };
  });

  constructor() {
    this.keymap.registerEscape({
      layer: 'selection',
      when: () => this.isFocusInsideFlow(),
      run: () => this.handleEscape(),
      destroyRef: this.destroyRef,
    });

    effect(() => {
      // Reset local Turn UI state whenever the active Session or selected Turn changes.
      this.sessionId();
      this.selectedTurnId();
      this.expandedGroupIds.set(new Set());
      this.inspectedStepId.set(null);
    });

    effect((onCleanup) => {
      const sid = this.sessionId();
      this.retryTick();
      this.state.set(emptySessionFlow);
      this.turnState.set(emptyTurnFlowState);
      this.showSkeleton.set(false);
      this.errorReason.set(null);
      this.nowMs.set(Date.now());

      const skeletonTimer = setTimeout(() => {
        if (!this.state().hasSnapshot && this.errorReason() === null) {
          this.showSkeleton.set(true);
        }
      }, SKELETON_DELAY_MS);

      const aborts = new AbortController();
      const streamProgram = Effect.gen(function* () {
        const api = yield* DesktopApi;
        return api['Session.events']({ sessionId: sid, afterSeq: 0 });
      }).pipe(
        Effect.flatMap((stream) =>
          stream.pipe(
            Stream.runForEach((item) =>
              Effect.sync(() => {
                this.showSkeleton.set(false);
                this.errorReason.set(null);
                this.state.update((prev) => applySessionFlowEvent(prev, item));
                this.turnState.update((prev) => applyTurnFlowEvent(prev, item));
                this.nowMs.set(Date.now());
              }),
            ),
          ),
        ),
        Effect.sandbox,
        Effect.tapError((cause) =>
          Effect.sync(() => {
            const err = findSessionError(cause);
            if (err !== null) {
              this.showSkeleton.set(false);
              this.errorReason.set(err.reason === 'RemoteOffline' ? 'offline' : 'error');
            }
          }),
        ),
        Effect.retry({
          schedule: Schedule.spaced(RESUBSCRIBE_AFTER),
          while: (cause) => !Cause.hasDies(cause) && findSessionError(cause) === null,
        }),
        Effect.ignore,
      );

      void this.runtime.run(streamProgram, { signal: aborts.signal });

      onCleanup(() => {
        clearTimeout(skeletonTimer);
        aborts.abort();
      });
    });
  }

  protected onSessionPillClick(pillId: string): void {
    if (pillId.startsWith('worker:')) {
      const workerId = pillId.slice('worker:'.length);
      const worker = this.state().workers.find((w) => w.sessionId === workerId);
      if (worker !== undefined) {
        this.tabs.openWorkersPanel(this.sessionId(), undefined, undefined, worker.sessionId);
        return;
      }
    }
    const turn = this.state().turns.find((t) => t.turnId === pillId);
    if (turn === undefined) return;
    this.flowPane.openTurn(this.sessionId(), turn.turnId);
  }

  protected onRewindClick(pillId: string): void {
    const turn = this.state().turns.find((t) => t.turnId === pillId);
    if (turn === undefined) return;
    this.flowPane.requestRewind(this.sessionId(), turn.turnId);
  }

  protected onJumpToThread(pillId: string): void {
    const turn = this.state().turns.find((t) => t.turnId === pillId);
    if (turn === undefined) return;
    this.flowPane.requestJumpToThread(this.sessionId(), turn.turnId);
  }

  protected jumpToSelectedTurn(): void {
    const turnId = this.selectedTurnId();
    if (turnId === null) return;
    this.flowPane.requestJumpToThread(this.sessionId(), turnId);
  }

  protected onTurnPillClick(pillId: string): void {
    const entry = this.builtTurnFlow()?.pills.find((e) => e.pill.id === pillId);
    if (entry === undefined) return;
    if (entry.kind === 'group' && entry.groupId !== undefined) {
      const groupId = entry.groupId;
      this.expandedGroupIds.update((prev) => {
        const next = new Set(prev);
        next.add(groupId);
        return next;
      });
      return;
    }
    if (entry.kind === 'step' && entry.stepId !== undefined) {
      this.inspectedStepId.set(entry.stepId);
      if (this.followLive()) {
        this.flowPane.setFollowLive(this.sessionId(), false);
      }
    }
  }

  protected onPermissionGateClick(gateId: string): void {
    this.flowPane.requestJumpToPermission(this.sessionId(), PermissionRequestId.make(gateId));
  }

  protected onUserPanned(): void {
    if (this.followLive()) {
      this.flowPane.setFollowLive(this.sessionId(), false);
    }
  }

  protected resumeFollowLive(): void {
    this.flowPane.setFollowLive(this.sessionId(), true);
  }

  protected closeInspector(): void {
    this.inspectedStepId.set(null);
  }

  protected backToSession(): void {
    this.flowPane.backToSession(this.sessionId(), { focusTurn: true });
  }

  private isFocusInsideFlow(): boolean {
    const active = this.document.activeElement;
    return active instanceof Node && this.host.nativeElement.contains(active);
  }

  private handleEscape(): void {
    const stepId = this.inspectedStepId();
    if (stepId !== null) {
      this.closeInspector();
      this.flowPane.requestFlowFocus(this.sessionId(), stepId);
      return;
    }
    if (this.selectedTurnId() !== null) {
      this.flowPane.backToSession(this.sessionId(), { focusTurn: true });
      return;
    }
    this.flowPane.requestComposerFocus(this.sessionId());
  }

  protected close(): void {
    this.flowPane.close(this.sessionId());
  }

  protected switchToBrowser(): void {
    this.flowPane.switchToBrowser(this.sessionId());
  }

  protected onRetry(): void {
    this.retryTick.update((n) => n + 1);
  }
}
