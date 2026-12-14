import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { AgentTile } from '@ui/agent-tile';
import { HlmBadgeImports } from '@ui/badge';
import { HlmButtonImports } from '@ui/button';
import { FlowContextHairline, FlowTimelineSkeleton } from '@ui/flow-timeline';
import { Cause, Effect, Stream } from 'effect';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import { findSessionError } from '../../../shared/sessions/session-helpers';
import type {
  SessionId,
  Step,
  StepId,
  WorkerGraphBranch,
  WorkerGraphStep,
  WorkerGraphTurnAnchor,
  WorkersGraphEvent,
} from '../../../shared/sessions/sessions.rpc';
import type { PaneId, WorkspacePanel } from '../../../shared/tabs/tabs.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { Keymap } from '../../core/keymap';
import { Tabs } from '../../core/tabs';
import { WorkersPaneState } from '../../core/workers-pane';
import { StepDetails } from './step-details';
import { formatElapsed } from './thread';
import {
  applyWorkersGraphEvent,
  branchJoinKind,
  emptyWorkersGraphState,
  formatWorkerContext,
  sortWorkersActiveFirst,
  workerBranchTint,
  workerStepToPillStatus,
  type WorkersGraphState,
} from './workers-graph-model';

const TICK_MS = 1000;
const SKELETON_DELAY_MS = 150;
const RUNNING_STEP_REFRESH_MS = 1500;

const DESTRUCTIVE_TINT = {
  stroke: 'color-mix(in oklab, var(--destructive) 65%, var(--border))',
  surface: 'color-mix(in oklab, var(--destructive) 8%, transparent)',
} as const;

export interface NestedWorkersEntry {
  readonly hasSnapshot: boolean;
  readonly workers: ReadonlyArray<WorkerGraphBranch>;
  readonly errorReason: 'offline' | 'error' | null;
}

const emptyNestedEntry: NestedWorkersEntry = {
  hasSnapshot: false,
  workers: [],
  errorReason: null,
};

/**
 * Horizontal **Workers branch graph** replacing the legacy flat Workers list:
 * every Worker in the Parent Session persists as one muted-tint horizontal branch (~52–56px row
 * spacing) off its Turn anchor (rejoining on `done`, capped on `failed`/`cancelled`), showing its
 * clickable header, clickable Step pills, inline token count + `2px` Context hairline (no bottom
 * footer), optional `▸ N nested` expansion, and a bottom `<app-step-details>` inspector drawer.
 */
@Component({
  selector: 'app-workers-panel',
  imports: [
    HlmBadgeImports,
    HlmButtonImports,
    AgentTile,
    FlowContextHairline,
    FlowTimelineSkeleton,
    StepDetails,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex h-full min-h-0 w-full flex-col gap-3',
    'data-testid': 'workers-panel',
  },
  template: `
    <div class="flex shrink-0 items-center justify-between gap-2 px-1">
      <div class="flex items-center gap-2">
        <span hlmBadge variant="secondary" class="tabular-nums" data-testid="workers-running" i18n
          >{{ runningCount() }} running</span
        >
        @if (workers().length > 0) {
          <span class="text-muted-foreground text-xs tabular-nums" data-testid="workers-total" i18n
            >{{ workers().length }} total</span
          >
        }
      </div>
    </div>

    @if (errorReason(); as reason) {
      <div
        class="border-border bg-card flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border p-6 text-center"
        data-testid="workers-error"
      >
        <p class="text-muted-foreground text-sm">
          @if (reason === 'offline') {
            <ng-container i18n>Remote device offline</ng-container>
          } @else {
            <ng-container i18n>Could not load Workers graph.</ng-container>
          }
        </p>
        <button
          type="button"
          hlmBtn
          variant="outline"
          size="sm"
          data-testid="workers-retry"
          (click)="retry.emit()"
          i18n
        >
          Retry
        </button>
      </div>
    } @else if (loading()) {
      <div class="flex-1 px-1 py-2" data-testid="workers-skeleton">
        <app-flow-timeline-skeleton />
      </div>
    } @else if (workers().length === 0) {
      <div
        class="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center"
        data-testid="workers-empty"
      >
        <h2 class="font-display text-foreground/85 text-xl font-normal" i18n>
          No Workers in this Session yet.
        </h2>
        <p class="text-muted-foreground max-w-sm text-sm" i18n>
          Workers spawned by the Agent will branch here off their Turn anchor.
        </p>
      </div>
    } @else {
      <div
        class="border-border/60 bg-background/40 relative flex-1 overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border p-3"
        data-testid="workers-branch-graph"
      >
        <!-- Parent Session trunk -->
        <div class="border-border/70 mb-3 flex flex-wrap items-center gap-1.5 border-b pb-2">
          <span class="bg-foreground/40 size-2 shrink-0 rounded-full" aria-hidden="true"></span>
          <span class="text-muted-foreground text-xs font-medium" i18n>Parent Session</span>
          @for (anchor of turns(); track anchor.turnId) {
            <span
              class="border-border/70 bg-muted/50 text-muted-foreground inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]"
              [attr.data-turn-anchor]="anchor.turnId"
            >
              <span class="truncate max-w-36">{{ anchor.label }}</span>
            </span>
          }
        </div>

        <!-- Vertical Worker cards with zero horizontal overflow -->
        <div class="flex min-w-0 flex-col gap-2">
          @for (worker of sortedWorkers(); track worker.sessionId; let i = $index) {
            @let tint = branchTintFor(worker, i);
            @let ctx = contextFor(worker);
            @let join = joinFor(worker);
            @let isFocused = focusedWorkerId() === worker.sessionId;
            <div
              class="relative flex min-w-0 flex-col gap-2 overflow-hidden rounded-xl border p-2.5 transition-colors"
              [class.ring-2]="isFocused"
              [class.ring-ring]="isFocused"
              [style.border-color]="tint.stroke"
              [style.background]="tint.surface"
              [attr.data-worker-id]="worker.sessionId"
              [attr.data-status]="worker.status"
              [attr.data-focused]="isFocused ? 'true' : null"
              [attr.data-join]="join"
              data-testid="worker-branch"
            >
              <!-- Clickable branch header: opens the Worker's Session -->
              <button
                type="button"
                class="group/hdr hover:bg-accent/50 focus-visible:ring-ring flex w-full min-w-0 flex-col gap-1 rounded-lg px-2 py-1 text-start transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 outline-none focus-visible:ring-2"
                data-testid="worker-branch-header"
                [attr.data-worker-id]="worker.sessionId"
                [attr.tabindex]="isActiveCell(worker.sessionId, null) ? 0 : -1"
                [attr.aria-label]="headerLabel(worker)"
                (focus)="onCellFocus(worker.sessionId, null)"
                (keydown)="onCellKeydown($event, worker, null)"
                (click)="openWorker.emit(worker)"
              >
                <span class="flex min-w-0 items-center gap-2">
                  <app-agent-tile
                    [agentId]="worker.agentId ?? ''"
                    [name]="worker.agentName ?? worker.title"
                    size="sm"
                  />
                  <span
                    class="min-w-0 flex-1 truncate text-xs font-medium"
                    data-testid="worker-title"
                    [title]="worker.title"
                    >{{ worker.title }}</span
                  >
                  @if (worker.status === 'requiresAction') {
                    <span
                      aria-hidden="true"
                      class="size-1.5 shrink-0 rounded-full bg-[var(--attention)]"
                      data-testid="worker-attention"
                    ></span>
                  } @else if (worker.status === 'running') {
                    <span
                      aria-hidden="true"
                      class="size-2.5 shrink-0 motion-safe:animate-spin rounded-full border-2 border-current border-t-transparent"
                      data-testid="worker-spinner"
                    ></span>
                  }
                  <span
                    aria-hidden="true"
                    class="text-muted-foreground shrink-0 text-[11px] opacity-0 transition-opacity duration-150 group-hover/hdr:opacity-100 group-focus-visible/hdr:opacity-100"
                  >
                    ↗
                  </span>
                </span>
                <span
                  class="text-muted-foreground flex min-w-0 items-center justify-between gap-2 text-[11px] tabular-nums"
                  data-testid="worker-meta"
                >
                  <span class="truncate">{{ meta(worker) }}</span>
                  @if (ctx.label) {
                    <span
                      class="shrink-0 font-mono text-[10px]"
                      data-testid="worker-context-tokens"
                      >{{ ctx.label }}</span
                    >
                  }
                </span>
                @if (ctx.ratio !== null) {
                  <app-flow-context-hairline [usedRatio]="ctx.ratio" />
                }
              </button>

              <!-- Vertical clickable Step list (no horizontal overflow) -->
              <div
                class="flex min-w-0 flex-col gap-1 overflow-x-hidden"
                data-testid="worker-steps-track"
              >
                @for (step of visibleSteps(worker); track step.stepId) {
                  @let pillStatus = stepStatus(step);
                  @let selected =
                    inspectedStepId() === step.stepId && inspectedWorkerId() === worker.sessionId;
                  <button
                    type="button"
                    class="border-border/80 bg-card hover:bg-accent focus-visible:ring-ring flex w-full min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 outline-none focus-visible:ring-2"
                    [class.border-destructive]="pillStatus === 'failed'"
                    [class.text-destructive]="pillStatus === 'failed'"
                    [class.ring-2]="selected"
                    [class.ring-ring]="selected"
                    [attr.data-worker-id]="worker.sessionId"
                    [attr.data-step-id]="step.stepId"
                    [attr.data-status]="pillStatus"
                    [attr.tabindex]="isActiveCell(worker.sessionId, step.stepId) ? 0 : -1"
                    data-testid="worker-step-pill"
                    (focus)="onCellFocus(worker.sessionId, step.stepId)"
                    (keydown)="onCellKeydown($event, worker, step)"
                    (click)="inspectStep.emit({ workerSessionId: worker.sessionId, step })"
                  >
                    <span
                      aria-hidden="true"
                      class="size-1.5 shrink-0 rounded-full"
                      [class.bg-[var(--flow-error)]]="pillStatus === 'failed'"
                      [class.bg-[var(--flow-model)]]="pillStatus === 'running'"
                      [class.motion-safe:animate-pulse]="pillStatus === 'running'"
                      [class.bg-[var(--flow-tool)]]="pillStatus === 'done'"
                      [class.bg-muted-foreground/50]="
                        pillStatus !== 'failed' && pillStatus !== 'running' && pillStatus !== 'done'
                      "
                    ></span>
                    <span
                      class="min-w-0 flex-1 truncate font-mono text-[11px]"
                      [title]="step.label"
                      >{{ step.label }}</span
                    >
                  </button>
                } @empty {
                  <span class="text-muted-foreground px-1 text-xs" i18n>No steps yet</span>
                }
                @if (worker.steps.length > 3) {
                  <button
                    type="button"
                    class="text-muted-foreground hover:text-foreground focus-visible:ring-ring self-start rounded px-1 py-0.5 text-[11px] tabular-nums transition-[color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 outline-none focus-visible:ring-2"
                    data-testid="worker-steps-toggle"
                    (click)="toggleWorkerSteps(worker.sessionId)"
                  >
                    @if (isStepsExpanded(worker.sessionId)) {
                      <ng-container i18n>Show recent</ng-container>
                    } @else {
                      <ng-container i18n>Show all {{ worker.steps.length }} steps</ng-container>
                    }
                  </button>
                }
              </div>

              <!-- Nested Workers toggle (collapsed by default) -->
              @if (worker.nestedWorkerCount > 0) {
                <button
                  type="button"
                  hlmBtn
                  variant="ghost"
                  size="sm"
                  class="h-7 shrink-0 self-start px-2 text-xs tabular-nums"
                  data-testid="worker-nested-toggle"
                  [attr.aria-expanded]="isNestedExpanded(worker.sessionId)"
                  (click)="toggleNested.emit(worker.sessionId)"
                >
                  <span aria-hidden="true">{{
                    isNestedExpanded(worker.sessionId) ? '▾' : '▸'
                  }}</span>
                  <span i18n>{{ worker.nestedWorkerCount }} nested</span>
                </button>
              }
            </div>

            <!-- On-demand nested Workers list -->
            @if (isNestedExpanded(worker.sessionId)) {
              @let nestedState = nestedStateFor(worker.sessionId);
              <div class="ml-8 flex flex-col gap-1.5" data-testid="worker-nested-branches">
                @if (nestedState.errorReason; as nestedErr) {
                  <div
                    class="border-border bg-card flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                    data-testid="worker-nested-error"
                  >
                    <span class="text-muted-foreground">
                      @if (nestedErr === 'offline') {
                        <ng-container i18n>Remote device offline</ng-container>
                      } @else {
                        <ng-container i18n>Could not load nested Workers.</ng-container>
                      }
                    </span>
                    <button
                      type="button"
                      hlmBtn
                      variant="outline"
                      size="sm"
                      class="h-6 px-2 text-xs"
                      data-testid="worker-nested-retry"
                      (click)="retryNested.emit(worker.sessionId)"
                      i18n
                    >
                      Retry
                    </button>
                  </div>
                } @else if (!nestedState.hasSnapshot) {
                  <span class="text-muted-foreground px-2 text-xs" i18n
                    >Loading nested workers…</span
                  >
                } @else {
                  @for (
                    nested of sortWorkers(nestedState.workers);
                    track nested.sessionId;
                    let ni = $index
                  ) {
                    @let nestedTint = branchTintFor(nested, i + ni + 1);
                    <div
                      class="flex min-h-[44px] items-center gap-2 rounded-lg border px-3 py-1.5 text-xs"
                      [style.border-color]="nestedTint.stroke"
                      [style.background]="nestedTint.surface"
                      [attr.data-worker-id]="nested.sessionId"
                      [attr.data-status]="nested.status"
                      data-testid="worker-nested-branch"
                    >
                      <button
                        type="button"
                        class="hover:underline max-w-44 shrink-0 truncate font-medium text-start"
                        (click)="openWorker.emit(nested)"
                      >
                        {{ nested.title }}
                      </button>
                      <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
                        @for (step of nested.steps; track step.stepId) {
                          @let pillStatus = stepStatus(step);
                          @let selected =
                            inspectedStepId() === step.stepId &&
                            inspectedWorkerId() === nested.sessionId;
                          <button
                            type="button"
                            class="border-border/80 bg-card hover:bg-accent focus-visible:ring-ring inline-flex h-6 max-w-40 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] outline-none focus-visible:ring-2"
                            [class.border-destructive]="pillStatus === 'failed'"
                            [class.text-destructive]="pillStatus === 'failed'"
                            [class.ring-2]="selected"
                            [class.ring-ring]="selected"
                            [attr.data-step-id]="step.stepId"
                            [attr.data-status]="pillStatus"
                            data-testid="worker-step-pill"
                            (click)="inspectStep.emit({ workerSessionId: nested.sessionId, step })"
                          >
                            <span class="truncate font-mono text-[10px]">{{ step.label }}</span>
                          </button>
                        }
                      </div>
                      <span class="text-muted-foreground shrink-0 tabular-nums">{{
                        nested.status
                      }}</span>
                    </div>
                  } @empty {
                    <span class="text-muted-foreground px-2 text-xs" i18n>No nested workers.</span>
                  }
                }
              </div>
            }
          }
        </div>
      </div>
    }

    <!-- Bottom Step inspector drawer -->
    @if (inspectedStep(); as step) {
      <section
        class="border-border bg-card flex max-h-72 shrink-0 flex-col overflow-hidden rounded-xl border"
        data-testid="workers-step-inspector"
      >
        <div class="border-border/60 flex items-center justify-between gap-2 border-b px-3 py-1.5">
          <span class="truncate font-mono text-xs">{{ step.title }}</span>
          <button
            type="button"
            hlmBtn
            variant="ghost"
            size="sm"
            class="h-6 px-2 text-xs"
            data-testid="workers-step-inspector-close"
            (click)="closeInspector.emit()"
            i18n
          >
            Close
          </button>
        </div>
        <div class="min-h-0 flex-1 overflow-auto p-3">
          <app-step-details [step]="step" prefix="worker-step" [live]="step.status === 'running'" />
        </div>
      </section>
    } @else if (inspectedStepError(); as stepErr) {
      <section
        class="border-border bg-card flex shrink-0 flex-col overflow-hidden rounded-xl border"
        data-testid="workers-step-inspector"
      >
        <div class="border-border/60 flex items-center justify-between gap-2 border-b px-3 py-1.5">
          <span class="text-muted-foreground text-xs">
            @if (stepErr === 'offline') {
              <ng-container i18n>Remote device offline</ng-container>
            } @else {
              <ng-container i18n>Could not load step details.</ng-container>
            }
          </span>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              class="h-6 px-2 text-xs"
              data-testid="workers-step-inspector-retry"
              (click)="retryStep.emit()"
              i18n
            >
              Retry
            </button>
            <button
              type="button"
              hlmBtn
              variant="ghost"
              size="sm"
              class="h-6 px-2 text-xs"
              data-testid="workers-step-inspector-close"
              (click)="closeInspector.emit()"
              i18n
            >
              Close
            </button>
          </div>
        </div>
      </section>
    }
  `,
})
export class WorkersPanel {
  readonly turns = input<ReadonlyArray<WorkerGraphTurnAnchor>>([]);
  readonly workers = input.required<ReadonlyArray<WorkerGraphBranch>>();
  readonly loading = input(false);
  readonly errorReason = input<'offline' | 'error' | null>(null);
  readonly focusedWorkerId = input<SessionId | null>(null);
  readonly inspectedWorkerId = input<SessionId | null>(null);
  readonly inspectedStepId = input<StepId | null>(null);
  readonly inspectedStep = input<Step | null>(null);
  readonly inspectedStepError = input<'offline' | 'error' | null>(null);
  readonly expandedNestedIds = input<ReadonlySet<SessionId>>(new Set());
  readonly nestedByParent = input<ReadonlyMap<SessionId, NestedWorkersEntry>>(new Map());

  readonly openWorker = output<WorkerGraphBranch>();
  readonly inspectStep = output<{
    readonly workerSessionId: SessionId;
    readonly step: WorkerGraphStep;
  }>();
  readonly closeInspector = output<void>();
  readonly retryStep = output<void>();
  readonly toggleNested = output<SessionId>();
  readonly retryNested = output<SessionId>();
  readonly retry = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly now = signal(Date.now());
  private readonly expandedStepWorkerIds = signal<ReadonlySet<SessionId>>(new Set());

  protected isStepsExpanded(workerId: SessionId): boolean {
    return this.expandedStepWorkerIds().has(workerId);
  }

  protected toggleWorkerSteps(workerId: SessionId): void {
    this.expandedStepWorkerIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(workerId)) next.delete(workerId);
      else next.add(workerId);
      return next;
    });
  }

  protected visibleSteps(worker: WorkerGraphBranch): ReadonlyArray<WorkerGraphStep> {
    if (worker.steps.length <= 3 || this.isStepsExpanded(worker.sessionId)) {
      return worker.steps;
    }
    return worker.steps.slice(-3);
  }
  private readonly focusedCell = signal<{
    readonly workerId: SessionId;
    readonly stepId: StepId | null;
  } | null>(null);

  protected readonly sortedWorkers = computed(() => sortWorkersActiveFirst(this.workers()));
  protected readonly sortWorkers = sortWorkersActiveFirst;

  protected readonly activeCell = computed(() => {
    const list = this.sortedWorkers();
    if (list.length === 0) return null;
    const current = this.focusedCell();
    if (current !== null) {
      const worker = list.find((w) => w.sessionId === current.workerId);
      if (worker !== undefined) {
        if (current.stepId === null || worker.steps.some((s) => s.stepId === current.stepId)) {
          return current;
        }
        return { workerId: worker.sessionId, stepId: null };
      }
    }
    const focusedId = this.focusedWorkerId();
    if (focusedId !== null && list.some((w) => w.sessionId === focusedId)) {
      return { workerId: focusedId, stepId: null };
    }
    const first = list[0];
    return first === undefined ? null : { workerId: first.sessionId, stepId: null };
  });

  protected readonly runningCount = computed(
    () =>
      this.workers().filter(
        (worker) => worker.status === 'running' || worker.status === 'requiresAction',
      ).length,
  );

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), TICK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected isActiveCell(workerId: SessionId, stepId: StepId | null): boolean {
    const active = this.activeCell();
    return active !== null && active.workerId === workerId && active.stepId === stepId;
  }

  protected onCellFocus(workerId: SessionId, stepId: StepId | null): void {
    this.focusedCell.set({ workerId, stepId });
  }

  protected onCellKeydown(
    event: KeyboardEvent,
    worker: WorkerGraphBranch,
    step: WorkerGraphStep | null,
  ): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (step === null) {
        this.openWorker.emit(worker);
      } else {
        this.inspectStep.emit({ workerSessionId: worker.sessionId, step });
      }
      return;
    }

    const list = this.sortedWorkers();
    const rowIndex = list.findIndex((w) => w.sessionId === worker.sessionId);
    if (rowIndex === -1) return;

    const currentCol =
      step === null ? 0 : worker.steps.findIndex((s) => s.stepId === step.stepId) + 1;

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const nextCol = event.key === 'ArrowRight' ? currentCol + 1 : currentCol - 1;
      if (nextCol < 0 || nextCol > worker.steps.length) return;
      event.preventDefault();
      event.stopPropagation();
      const nextStepId = nextCol === 0 ? null : (worker.steps[nextCol - 1]?.stepId ?? null);
      this.focusCell(worker.sessionId, nextStepId);
      return;
    }

    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const nextRowIndex = event.key === 'ArrowDown' ? rowIndex + 1 : rowIndex - 1;
      const targetWorker = list[nextRowIndex];
      if (targetWorker === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      const clampedCol = Math.min(currentCol, targetWorker.steps.length);
      const nextStepId =
        clampedCol === 0 ? null : (targetWorker.steps[clampedCol - 1]?.stepId ?? null);
      this.focusCell(targetWorker.sessionId, nextStepId);
    }
  }

  private focusCell(workerId: SessionId, stepId: StepId | null): void {
    this.focusedCell.set({ workerId, stepId });
    const el = this.host.nativeElement;
    const selector =
      stepId === null
        ? `[data-testid="worker-branch-header"][data-worker-id="${workerId}"]`
        : `[data-testid="worker-step-pill"][data-worker-id="${workerId}"][data-step-id="${stepId}"]`;
    const target = el.querySelector<HTMLElement>(selector);
    if (target === null) return;
    target.focus({ preventScroll: true });
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  protected branchTintFor(worker: WorkerGraphBranch, index: number) {
    return worker.status === 'failed' ? DESTRUCTIVE_TINT : workerBranchTint(index);
  }

  protected contextFor(worker: WorkerGraphBranch) {
    return formatWorkerContext(worker.contextUsage);
  }

  protected joinFor(worker: WorkerGraphBranch) {
    return branchJoinKind(worker.status);
  }

  protected stepStatus(step: WorkerGraphStep) {
    return workerStepToPillStatus(step);
  }

  protected isNestedExpanded(workerId: SessionId): boolean {
    return this.expandedNestedIds().has(workerId);
  }

  protected nestedStateFor(workerId: SessionId): NestedWorkersEntry {
    return this.nestedByParent().get(workerId) ?? emptyNestedEntry;
  }

  protected meta(worker: WorkerGraphBranch): string {
    const parts: string[] = [];
    const model = worker.modelName ?? worker.agentName;
    if (model !== undefined) parts.push(model);
    if (worker.startedAt !== undefined) {
      const end = worker.endedAt ?? this.now();
      parts.push(formatElapsed(Math.max(0, end - worker.startedAt)));
    }
    return parts.join(' · ');
  }

  protected headerLabel(worker: WorkerGraphBranch): string {
    return $localize`${worker.title}. Open Worker session`;
  }
}

/**
 * PanelRegistry host for `Workers` Panels: subscribes to `Session.workersGraph`, handles
 * on-demand `Session.getStep` (with lightweight refresh while `running`) and nested Worker
 * subscriptions, and opens clicked Worker branches in the Tab.
 */
@Component({
  selector: 'app-workers-panel-host',
  imports: [WorkersPanel, HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 min-w-0 flex-col' },
  template: `
    @if (sidebar()) {
      <header
        class="border-border/60 flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3"
        data-testid="workers-pane-header"
      >
        <div class="flex min-w-0 items-center gap-1.5">
          <svg
            aria-hidden="true"
            class="text-muted-foreground size-3.5 shrink-0"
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
          <span class="text-xs font-medium" i18n>Workers</span>
        </div>
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground size-6 transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
          aria-label="Close Workers"
          i18n-aria-label
          data-testid="workers-pane-close"
          (click)="closeSidebar()"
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
      </header>
    }
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden" [class.p-3]="sidebar()">
      <app-workers-panel
        aria-label="Workers"
        i18n-aria-label
        [turns]="graphState().turns"
        [workers]="graphState().workers"
        [loading]="showSkeleton()"
        [errorReason]="errorReason()"
        [focusedWorkerId]="focusedWorkerId()"
        [inspectedWorkerId]="inspectedTarget()?.workerSessionId ?? null"
        [inspectedStepId]="inspectedTarget()?.stepId ?? null"
        [inspectedStep]="inspectedStep()"
        [inspectedStepError]="inspectedStepError()"
        [expandedNestedIds]="expandedNestedIds()"
        [nestedByParent]="nestedByParent()"
        (openWorker)="openWorker($event)"
        (inspectStep)="onInspectStep($event)"
        (closeInspector)="closeInspector()"
        (retryStep)="onRetryStep()"
        (toggleNested)="onToggleNested($event)"
        (retryNested)="onRetryNested($event)"
        (retry)="onRetry()"
      />
    </div>
  `,
})
export class WorkersPanelHost {
  readonly panel = input<WorkspacePanel | null>(null);
  readonly sessionIdInput = input<SessionId | null>(null);
  readonly projectId = input.required<ProjectId>();
  readonly paneId = input<PaneId | null>(null);
  readonly sidebar = input<boolean>(false);

  private readonly tabs = inject(Tabs);
  private readonly workersPane = inject(WorkersPaneState);
  private readonly runtime = inject(EffectRuntime);
  private readonly keymap = inject(Keymap);

  protected readonly graphState = signal<WorkersGraphState>(emptyWorkersGraphState);
  protected readonly showSkeleton = signal(false);
  protected readonly errorReason = signal<'offline' | 'error' | null>(null);
  protected readonly inspectedTarget = signal<{
    readonly workerSessionId: SessionId;
    readonly stepId: StepId;
  } | null>(null);
  protected readonly inspectedStep = signal<Step | null>(null);
  protected readonly inspectedStepError = signal<'offline' | 'error' | null>(null);
  protected readonly expandedNestedIds = signal<ReadonlySet<SessionId>>(new Set());
  protected readonly nestedByParent = signal<ReadonlyMap<SessionId, NestedWorkersEntry>>(new Map());

  private readonly retryTick = signal(0);
  private readonly stepRetryTick = signal(0);
  private readonly nestedAborts = new Map<SessionId, AbortController>();

  private readonly sessionId = computed((): SessionId | null => {
    const direct = this.sessionIdInput();
    if (direct !== null) return direct;
    const spec = this.panel()?.spec;
    return spec?._tag === 'Workers' ? spec.sessionId : null;
  });

  protected readonly focusedWorkerId = computed((): SessionId | null =>
    this.sidebar()
      ? this.workersPane.focusedWorkerId(this.sessionId())
      : (this.tabs.activeTabOverlay()?.focusedWorkerId ?? null),
  );

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => {
      for (const ac of this.nestedAborts.values()) ac.abort();
      this.nestedAborts.clear();
    });

    // Register Workers overlay as a modal only when rendered as a full-tab overlay (not in sidebar mode).
    effect((onCleanup) => {
      if (this.sidebar()) return;
      const releaseModal = this.keymap.pushModal({
        onEscape: () => {
          if (this.inspectedTarget() !== null) {
            this.closeInspector();
          } else {
            this.tabs.closeTabOverlay();
          }
        },
      });
      onCleanup(releaseModal);
    });

    // Main `Session.workersGraph` subscription with ~150ms-delayed skeleton.
    effect((onCleanup) => {
      const sid = this.sessionId();
      this.retryTick();
      untracked(() => {
        this.graphState.set(emptyWorkersGraphState);
        this.showSkeleton.set(false);
        this.errorReason.set(null);
        this.inspectedTarget.set(null);
        this.inspectedStep.set(null);
      });
      if (sid === null) return;

      const skeletonTimer = setTimeout(() => {
        if (!this.graphState().hasSnapshot && this.errorReason() === null) {
          this.showSkeleton.set(true);
        }
      }, SKELETON_DELAY_MS);

      const aborts = new AbortController();
      const onEvent = (event: WorkersGraphEvent) => {
        this.showSkeleton.set(false);
        this.errorReason.set(null);
        this.graphState.update((prev) => applyWorkersGraphEvent(prev, event));
      };
      const program = Effect.gen(function* () {
        const api = yield* DesktopApi;
        yield* api['Session.workersGraph']({ sessionId: sid }).pipe(
          Stream.runForEach((event: WorkersGraphEvent) => Effect.sync(() => onEvent(event))),
        );
      }).pipe(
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

      void this.runtime.run(program, { signal: aborts.signal });

      onCleanup(() => {
        clearTimeout(skeletonTimer);
        aborts.abort();
      });
    });

    // On-demand `Session.getStep` fetch + lightweight refresh while `running`.
    effect((onCleanup) => {
      const target = this.inspectedTarget();
      this.stepRetryTick();
      if (target === null) {
        this.inspectedStep.set(null);
        this.inspectedStepError.set(null);
        return;
      }

      untracked(() => {
        this.inspectedStepError.set(null);
      });

      const aborts = new AbortController();
      let refreshTimer: ReturnType<typeof setTimeout> | null = null;

      const fetchStep = () => {
        const program = Effect.gen(function* () {
          const api = yield* DesktopApi;
          return yield* api['Session.getStep']({
            sessionId: target.workerSessionId,
            stepId: target.stepId,
          });
        }).pipe(
          Effect.tap((step) =>
            Effect.sync(() => {
              this.inspectedStep.set(step);
              this.inspectedStepError.set(null);
              if (step.status === 'running' && !aborts.signal.aborted) {
                refreshTimer = setTimeout(fetchStep, RUNNING_STEP_REFRESH_MS);
              }
            }),
          ),
          Effect.sandbox,
          Effect.tapError((cause) =>
            Effect.sync(() => {
              const err = findSessionError(cause);
              this.inspectedStep.set(null);
              this.inspectedStepError.set(err?.reason === 'RemoteOffline' ? 'offline' : 'error');
            }),
          ),
          Effect.ignore,
        );
        void this.runtime.run(program, { signal: aborts.signal });
      };

      fetchStep();

      onCleanup(() => {
        if (refreshTimer !== null) clearTimeout(refreshTimer);
        aborts.abort();
      });
    });
  }

  protected closeSidebar(): void {
    const sid = this.sessionId();
    if (sid !== null) this.workersPane.close(sid);
  }

  protected openWorker(worker: WorkerGraphBranch): void {
    const parentId = this.sessionId();
    if (parentId === null) return;
    this.tabs.openWorkerFromPanel(
      { id: worker.sessionId, projectId: this.projectId(), title: worker.title },
      [parentId],
      this.paneId() ?? undefined,
    );
  }

  protected onInspectStep(event: {
    readonly workerSessionId: SessionId;
    readonly step: WorkerGraphStep;
  }): void {
    this.inspectedTarget.set({
      workerSessionId: event.workerSessionId,
      stepId: event.step.stepId,
    });
  }

  protected closeInspector(): void {
    this.inspectedTarget.set(null);
    this.inspectedStep.set(null);
    this.inspectedStepError.set(null);
  }

  protected onRetryStep(): void {
    this.stepRetryTick.update((n) => n + 1);
  }

  protected onToggleNested(workerId: SessionId): void {
    const expanded = this.expandedNestedIds().has(workerId);
    if (expanded) {
      this.nestedAborts.get(workerId)?.abort();
      this.nestedAborts.delete(workerId);
      this.expandedNestedIds.update((prev) => {
        const next = new Set(prev);
        next.delete(workerId);
        return next;
      });
      return;
    }

    this.expandedNestedIds.update((prev) => {
      const next = new Set(prev);
      next.add(workerId);
      return next;
    });
    this.subscribeNested(workerId);
  }

  protected onRetryNested(workerId: SessionId): void {
    this.nestedAborts.get(workerId)?.abort();
    this.nestedAborts.delete(workerId);
    this.subscribeNested(workerId);
  }

  private subscribeNested(workerId: SessionId): void {
    this.nestedByParent.update((prev) => {
      const next = new Map(prev);
      next.set(workerId, emptyNestedEntry);
      return next;
    });

    const aborts = new AbortController();
    this.nestedAborts.set(workerId, aborts);
    let nestedState = emptyWorkersGraphState;
    const onNestedEvent = (event: WorkersGraphEvent) => {
      nestedState = applyWorkersGraphEvent(nestedState, event);
      this.nestedByParent.update((prev) => {
        const next = new Map(prev);
        next.set(workerId, {
          hasSnapshot: nestedState.hasSnapshot,
          workers: nestedState.workers,
          errorReason: null,
        });
        return next;
      });
    };
    const program = Effect.gen(function* () {
      const api = yield* DesktopApi;
      yield* api['Session.workersGraph']({ sessionId: workerId }).pipe(
        Stream.runForEach((event: WorkersGraphEvent) => Effect.sync(() => onNestedEvent(event))),
      );
    }).pipe(
      Effect.sandbox,
      Effect.tapError((cause) =>
        Effect.sync(() => {
          if (Cause.hasInterruptsOnly(cause)) return;
          const err = findSessionError(cause);
          this.nestedByParent.update((prev) => {
            const next = new Map(prev);
            next.set(workerId, {
              hasSnapshot: false,
              workers: [],
              errorReason: err?.reason === 'RemoteOffline' ? 'offline' : 'error',
            });
            return next;
          });
        }),
      ),
      Effect.ignore,
    );

    void this.runtime.run(program, { signal: aborts.signal });
  }

  protected onRetry(): void {
    this.retryTick.update((n) => n + 1);
  }
}
