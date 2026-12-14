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
  Flamegraph,
  formatFlamegraphDuration,
  formatFlamegraphTokens,
  type FlamegraphMode,
  type FlamegraphNode,
} from '@ui/flamegraph';
import {
  FlowContextHairline,
  FlowTimeline,
  FlowTimelineSkeleton,
  type FlowTimelineFocusRequest,
} from '@ui/flow-timeline';
import { Cause, Effect, Stream } from 'effect';
import { findSessionError, formatCompactTokens } from '../../../shared/sessions/session-helpers';
import {
  PermissionRequestId,
  SessionId,
  StepId,
  TurnId,
  type ContextUsage,
  type Step,
} from '../../../shared/sessions/sessions.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { FlowPaneState, STEP_DETAILS_VIEW, type FlowViewMode } from '../../core/flow-pane';
import { Keymap } from '../../core/keymap';
import { Tabs } from '../../core/tabs';
import {
  applyFlamegraphEvent,
  buildSessionFlamegraph,
  emptyFlamegraphState,
  type FlamegraphTranscriptState,
} from './flamegraph-model';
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

const SKELETON_DELAY_MS = 150;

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
        label: `${formatCompactTokens(usage.used)} / ${formatCompactTokens(usage.capacity)} (${pct}%)`,
        ratio: usage.capacity > 0 ? usage.used / usage.capacity : null,
      };
    }
    case 'countOnly':
      return { label: `${formatCompactTokens(usage.used)} tokens`, ratio: null };
    case 'historical': {
      if (usage.capacity !== undefined && usage.capacity > 0) {
        const pct = Math.round((usage.used / usage.capacity) * 100);
        return {
          label: `${formatCompactTokens(usage.used)} / ${formatCompactTokens(usage.capacity)} (${pct}%)`,
          ratio: usage.used / usage.capacity,
        };
      }
      return { label: `${formatCompactTokens(usage.used)} tokens`, ratio: null };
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
    Flamegraph,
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
        @if (viewMode() === 'timeline' && selectedTurnId() !== null) {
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
          <div
            class="bg-muted ml-1 inline-flex rounded-md p-0.5 text-[11px]"
            role="group"
            aria-label="Flow view"
            i18n-aria-label
          >
            <button
              type="button"
              class="rounded px-2 py-0.5 transition-colors"
              [class.bg-background]="viewMode() === 'timeline'"
              [class.text-foreground]="viewMode() === 'timeline'"
              [class.font-medium]="viewMode() === 'timeline'"
              [class.text-muted-foreground]="viewMode() !== 'timeline'"
              [attr.aria-pressed]="viewMode() === 'timeline'"
              data-testid="flow-mode-timeline"
              (click)="setViewMode('timeline')"
              i18n
            >
              Timeline
            </button>
            <button
              type="button"
              class="rounded px-2 py-0.5 transition-colors"
              [class.bg-background]="viewMode() === 'flamegraph'"
              [class.text-foreground]="viewMode() === 'flamegraph'"
              [class.font-medium]="viewMode() === 'flamegraph'"
              [class.text-muted-foreground]="viewMode() !== 'flamegraph'"
              [attr.aria-pressed]="viewMode() === 'flamegraph'"
              data-testid="flow-mode-flamegraph"
              (click)="setViewMode('flamegraph')"
              i18n
            >
              Flamegraph
            </button>
          </div>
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
        @if (!embedded() && canSwitchToBrowser()) {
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
        @if (!embedded()) {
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
        }
      </div>
    </header>

    @if (viewMode() === 'timeline') {
      <div
        class="border-border/50 text-muted-foreground flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1 text-[11px]"
        data-testid="flow-timeline-legend"
      >
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-[var(--flow-turn)]" aria-hidden="true"></span>
          <span i18n>Turn</span>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-[var(--flow-worker)]" aria-hidden="true"></span>
          <span i18n>Worker</span>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-[var(--flow-thought)]" aria-hidden="true"></span>
          <span i18n>Thinking</span>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-[var(--flow-tool-read)]" aria-hidden="true"></span>
          <span i18n>Read</span>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-[var(--flow-tool-write)]" aria-hidden="true"></span>
          <span i18n>Write</span>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-[var(--flow-tool-exec)]" aria-hidden="true"></span>
          <span i18n>Exec</span>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full bg-[var(--flow-waiting)]" aria-hidden="true"></span>
          <span i18n>Waiting</span>
        </span>
      </div>
    }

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
      } @else if (viewMode() === 'flamegraph') {
        @if (flamegraphRoot(); as root) {
          <app-flamegraph
            [root]="root"
            [mode]="flamegraphMode()"
            [selectedId]="inspectedFlameNode()?.id ?? null"
            [live]="isRunning()"
            (modeChange)="flamegraphMode.set($event)"
            (nodeSelected)="onFlameNodeSelected($event)"
          />
          @if (inspectedFlameNode(); as node) {
            <section
              class="border-border/60 bg-background flex max-h-64 shrink-0 flex-col border-t"
              data-testid="flow-flamegraph-inspector"
            >
              <div
                class="border-border/60 flex h-8 shrink-0 items-center justify-between gap-2 border-b px-3"
              >
                <div class="flex min-w-0 items-center gap-2">
                  <span class="truncate text-xs font-medium">{{ node.label }}</span>
                  <span class="text-muted-foreground shrink-0 text-[11px] tabular-nums">
                    {{ formatFlameDuration(node.endMs - node.startMs) }}
                    @if (node.tokens > 0) {
                      · {{ formatFlameTokens(node.tokens) }} tokens
                    }
                  </span>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  @if (node.category === 'waiting') {
                    <button
                      hlmBtn
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="text-muted-foreground h-6 px-2 text-xs font-normal"
                      data-testid="flow-flame-jump-permission"
                      (click)="jumpToFlamePermission(node.id)"
                      i18n
                    >
                      Jump to approval
                    </button>
                  } @else if (node.category === 'subagent') {
                    <button
                      hlmBtn
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="text-muted-foreground h-6 px-2 text-xs font-normal"
                      data-testid="flow-flame-open-worker"
                      (click)="openFlameWorker(node.id)"
                      i18n
                    >
                      Open Worker
                    </button>
                  } @else if (node.category === 'turn' || node.category === 'model') {
                    <button
                      hlmBtn
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="text-muted-foreground h-6 px-2 text-xs font-normal"
                      data-testid="flow-flame-jump-thread"
                      (click)="jumpToFlameTurn(node.id)"
                      i18n
                    >
                      Jump to Thread
                    </button>
                  }
                  <button
                    hlmBtn
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    class="text-muted-foreground size-6"
                    aria-label="Close inspector"
                    i18n-aria-label
                    data-testid="flow-flame-inspector-close"
                    (click)="inspectedFlameNode.set(null)"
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
              @if (inspectedFlameStepInputs(); as stepInputs) {
                <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2">
                  @if (stepDetailsView) {
                    <ng-container *ngComponentOutlet="stepDetailsView; inputs: stepInputs" />
                  }
                </div>
              }
            </section>
          }
        } @else {
          <div
            class="text-muted-foreground flex flex-1 flex-col items-center justify-center px-6 text-center text-xs"
            data-testid="flow-flamegraph-empty"
          >
            <p class="text-foreground/80 font-medium" i18n>No Turns yet</p>
            <p class="mt-1 max-w-56" i18n>
              Send a message to see where this Session and its Agents spend time.
            </p>
          </div>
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
        <span class="text-foreground/80 text-[10px] tabular-nums">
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
  readonly embedded = input<boolean>(false);

  protected readonly state = signal<SessionFlowState>(emptySessionFlow);
  protected readonly turnState = signal<TurnFlowState>(emptyTurnFlowState);
  protected readonly flameState = signal<FlamegraphTranscriptState>(emptyFlamegraphState);
  protected readonly workerFlameStates = signal<ReadonlyMap<SessionId, FlamegraphTranscriptState>>(
    new Map(),
  );
  protected readonly flamegraphMode = signal<FlamegraphMode>('time');
  protected readonly inspectedFlameNode = signal<FlamegraphNode | null>(null);
  protected readonly showSkeleton = signal(false);
  protected readonly errorReason = signal<'offline' | 'error' | null>(null);
  protected readonly nowMs = signal(Date.now());
  protected readonly expandedGroupIds = signal<ReadonlySet<string>>(new Set());
  protected readonly inspectedStepId = signal<StepId | null>(null);
  private readonly retryTick = signal(0);

  protected readonly viewMode = computed(() => this.flowPane.viewMode(this.sessionId()));

  protected readonly flamegraphRoot = computed(() =>
    buildSessionFlamegraph(this.flameState(), this.workerFlameStates(), this.nowMs()),
  );

  protected readonly inspectedFlameStepInputs = computed(() => {
    const node = this.inspectedFlameNode();
    if (node === null || node.category !== 'tool' || !node.id.startsWith('step:')) return null;
    const stepId = StepId.make(node.id.slice('step:'.length));
    let step: Step | undefined = this.flameState().steps.find((s) => s.id === stepId);
    if (step === undefined) {
      for (const wState of this.workerFlameStates().values()) {
        step = wState.steps.find((s) => s.id === stepId);
        if (step !== undefined) break;
      }
    }
    if (step === undefined) return null;
    return {
      step,
      prefix: 'receipt-step' as const,
      live: step.status === 'running' || step.status === 'pending',
    };
  });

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
      this.flameState.set(emptyFlamegraphState);
      this.workerFlameStates.set(new Map());
      this.inspectedFlameNode.set(null);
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
                this.flameState.update((prev) => applyFlamegraphEvent(prev, item));
                this.nowMs.set(Date.now());
              }),
            ),
          ),
        ),
        Effect.sandbox,
        Effect.tapError((cause) =>
          Effect.sync(() => {
            if (Cause.hasInterruptsOnly(cause)) return;
            const err = findSessionError(cause);
            this.showSkeleton.set(false);
            this.errorReason.set(err?.reason === 'RemoteOffline' ? 'offline' : 'error');
          }),
        ),
        Effect.ignore,
      );

      void this.runtime.run(streamProgram, { signal: aborts.signal });

      onCleanup(() => {
        clearTimeout(skeletonTimer);
        aborts.abort();
      });
    });

    // Subscribe to spawned Worker transcripts while Flamegraph mode is active so Subagent bars show nested spans.
    effect((onCleanup) => {
      if (this.viewMode() !== 'flamegraph') return;
      const workerIds = this.flameState().workers.map((w) => w.sessionId);
      if (workerIds.length === 0) return;
      const aborts = new AbortController();
      for (const workerId of workerIds) {
        const workerProgram = Effect.gen(function* () {
          const api = yield* DesktopApi;
          return api['Session.events']({ sessionId: workerId, afterSeq: 0 });
        }).pipe(
          Effect.flatMap((stream) =>
            stream.pipe(
              Stream.runForEach((item) =>
                Effect.sync(() => {
                  this.workerFlameStates.update((prev) => {
                    const next = new Map(prev);
                    const current = next.get(workerId) ?? emptyFlamegraphState;
                    next.set(workerId, applyFlamegraphEvent(current, item));
                    return next;
                  });
                  this.nowMs.set(Date.now());
                }),
              ),
            ),
          ),
          Effect.ignore,
        );
        void this.runtime.run(workerProgram, { signal: aborts.signal });
      }
      onCleanup(() => {
        aborts.abort();
      });
    });

    // Keep live durations ticking every second while a Turn is running.
    effect((onCleanup) => {
      if (!this.isRunning()) return;
      const interval = setInterval(() => {
        this.nowMs.set(Date.now());
      }, 1_000);
      onCleanup(() => {
        clearInterval(interval);
      });
    });
  }

  protected setViewMode(mode: FlowViewMode): void {
    this.flowPane.setViewMode(this.sessionId(), mode);
    this.inspectedFlameNode.set(null);
  }

  protected onFlameNodeSelected(node: FlamegraphNode): void {
    this.inspectedFlameNode.set(node);
  }

  protected jumpToFlamePermission(nodeId: string): void {
    if (!nodeId.startsWith('perm:')) return;
    this.flowPane.requestJumpToPermission(
      this.sessionId(),
      PermissionRequestId.make(nodeId.slice('perm:'.length)),
    );
  }

  protected openFlameWorker(nodeId: string): void {
    if (!nodeId.startsWith('worker:')) return;
    const workerId = SessionId.make(nodeId.slice('worker:'.length));
    this.tabs.openWorkersPanel(this.sessionId(), undefined, undefined, workerId);
  }

  protected jumpToFlameTurn(nodeId: string): void {
    if (nodeId.startsWith('turn:')) {
      this.flowPane.requestJumpToThread(
        this.sessionId(),
        TurnId.make(nodeId.slice('turn:'.length)),
      );
      return;
    }
    if (nodeId.startsWith('model:')) {
      const rest = nodeId.slice('model:'.length);
      const lastColon = rest.lastIndexOf(':');
      if (lastColon > 0) {
        this.flowPane.requestJumpToThread(this.sessionId(), TurnId.make(rest.slice(0, lastColon)));
      }
    }
  }

  protected formatFlameDuration(ms: number): string {
    return formatFlamegraphDuration(ms);
  }

  protected formatFlameTokens(tokens: number): string {
    return formatFlamegraphTokens(tokens);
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
    if (entry.kind === 'worker' && entry.workerSessionId !== undefined) {
      this.tabs.openWorkersPanel(this.sessionId(), undefined, undefined, entry.workerSessionId);
      return;
    }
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
