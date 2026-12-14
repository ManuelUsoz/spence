import {
  DiffPatch,
  type DiffHunk,
  type DiffPatchCommentEdit,
  type DiffPatchCommentSubmit,
} from '@ui/diff';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  LOCALE_ID,
  output,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { HlmButtonImports } from '@ui/button';
import { HlmTraceImports } from '@ui/trace';
import type { ComposerDiffComment, TurnId } from '../../../shared/sessions/sessions.rpc';
import { formatContextUsageReading, formatTurnUsageDetail } from './context-budget';
import { formatUsageDuration } from '../../core/usage-format';
import { commentsForFile } from './diff-comments';
import type { DiffCommentAddedEvent } from './live-diff-panel';
import { StepDetails } from './step-details';
import {
  changedFiles,
  diffStats,
  formatStepDuration,
  hunksForDiff,
  isMachineStepTarget,
  stepTarget,
  traceStepStatus,
  permissionMark,
  type ThreadPermission,
  type TurnWork,
} from './thread';
import { stepIconName, threadIcons } from './step-icons';

const SLOW_STEP_MS = 10_000;
type StepItem = TurnWork['steps'][number];

/** The finished Turn folded into a Receipt: changed files, Steps, Thought, total time, and Turn actions. */
@Component({
  selector: 'app-receipt',
  imports: [NgIcon, HlmButtonImports, HlmTraceImports, DiffPatch, StepDetails],
  providers: [provideIcons(threadIcons)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2 text-sm', 'data-testid': 'receipt' },
  template: `
    <div class="flex w-full items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-1">
        <button
          type="button"
          class="text-muted-foreground hover:text-foreground flex min-w-0 items-center gap-1.5 text-[13px] tabular-nums transition-colors duration-150 ease-[var(--ease-out)]"
          data-testid="receipt-summary"
          [title]="summaryLine()"
          [attr.aria-expanded]="expanded()"
          (click)="expanded.set(!expanded())"
        >
          <span
            aria-hidden="true"
            class="inline-block transition-transform duration-150 ease-[var(--ease-out)] motion-reduce:transition-none"
            [class.rotate-90]="expanded()"
            >›</span
          >
          <span class="truncate">{{ summaryLine() }}</span>
        </button>
        @if (files().length > 0) {
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground hover:text-foreground size-6 shrink-0 transition-[transform,color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
            aria-label="Review Turn diff"
            i18n-aria-label
            title="Review Turn diff"
            i18n-title
            data-testid="receipt-open-diff"
            (click)="openDiff.emit()"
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
              <path d="M12 3v14" />
              <path d="M5 10h14" />
              <path d="M5 21h14" />
            </svg>
          </button>
        }
      </div>

      <div
        class="flex shrink-0 items-center gap-0.5"
        role="toolbar"
        aria-label="Turn actions"
        i18n-aria-label
        data-testid="turn-actions"
      >
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground hover:text-foreground size-7 shrink-0 rounded-lg transition-[transform,color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
          aria-label="Open Turn in Flow"
          i18n-aria-label
          title="Open Turn in Flow"
          i18n-title
          data-testid="receipt-open-flow"
          (click)="openFlow.emit()"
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
            <rect x="2" y="9" width="6" height="6" rx="1.5" />
            <rect x="16" y="4" width="6" height="6" rx="1.5" />
            <rect x="16" y="14" width="6" height="6" rx="1.5" />
            <path d="M8 12h4" />
            <path d="M12 12V7h4" />
            <path d="M12 12v5h4" />
          </svg>
        </button>
        @if (canCopy()) {
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground hover:text-foreground size-7 shrink-0 rounded-lg transition-[transform,color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
            data-testid="turn-copy"
            [attr.aria-label]="copied() ? copiedLabel : copyLabel"
            [title]="copied() ? copiedLabel : copyLabel"
            (click)="copyTurn.emit()"
          >
            @if (copied()) {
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
        }
        @if (canResend()) {
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground hover:text-foreground size-7 shrink-0 rounded-lg transition-[transform,color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
            data-testid="turn-resend"
            aria-label="Resend"
            i18n-aria-label
            title="Resend"
            i18n-title
            [disabled]="busy()"
            (click)="resendTurn.emit()"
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
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
          </button>
        }
        @if (canEdit()) {
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground hover:text-foreground size-7 shrink-0 rounded-lg transition-[transform,color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
            data-testid="turn-edit"
            [attr.aria-label]="editLabel()"
            [title]="editLabel()"
            [disabled]="busy()"
            (click)="editTurn.emit()"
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
        @if (canFork()) {
          <span class="bg-border mx-1 h-4 w-px" aria-hidden="true"></span>
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="sm"
            class="text-muted-foreground hover:text-foreground h-7 gap-1.5 rounded-lg px-2 text-xs font-medium transition-[transform,color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
            data-testid="turn-fork"
            [disabled]="forking()"
            (click)="forkTurn.emit()"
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
            <span class="inline-grid">
              <span
                class="col-start-1 row-start-1"
                [class.invisible]="!forking()"
                [attr.aria-hidden]="!forking() ? 'true' : null"
                i18n
                >Forking…</span
              >
              <span
                class="col-start-1 row-start-1"
                [class.invisible]="forking()"
                [attr.aria-hidden]="forking() ? 'true' : null"
                i18n
                >Fork</span
              >
            </span>
          </button>
        }
      </div>
    </div>

    <div
      class="grid transition-[grid-template-rows,opacity] duration-180 ease-[var(--ease-out)] motion-reduce:transition-none"
      [class]="expanded() ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'"
      [attr.inert]="expanded() ? null : ''"
      data-testid="receipt-details"
    >
      <div class="flex min-h-0 flex-col gap-2 overflow-hidden">
        @if (files().length > 0) {
          <div class="flex flex-wrap gap-2">
            @for (file of files(); track file.path) {
              @let commentCount = commentsFor(file.path).length;
              <button
                type="button"
                hlmBtn
                variant="outline"
                size="sm"
                class="gap-1.5 font-mono text-xs font-normal"
                [class.ring-primary]="selectedFile() === file.path"
                (click)="toggleFile(file.path)"
                [attr.aria-expanded]="selectedFile() === file.path"
              >
                {{ file.name }}
                <span class="tabular-nums text-muted-foreground">
                  +{{ file.stats.added }} −{{ file.stats.removed }}
                </span>
                @if (commentCount > 0) {
                  <span
                    class="bg-primary/15 text-primary rounded-full px-1.5 font-sans text-[10px] font-medium tabular-nums"
                    data-testid="receipt-file-comment-count"
                    >{{ commentCount }}</span
                  >
                }
              </button>
            }
          </div>
        }

        @if (selectedFile(); as path) {
          <div data-testid="file-diff">
            <app-diff-patch
              [hunks]="diffFor(path)"
              [commentable]="true"
              [comments]="commentsFor(path)"
              (addComment)="onAddComment(path, $event)"
              (editComment)="editComment.emit($event)"
              (removeComment)="removeComment.emit($event)"
            />
          </div>
        }

        @if (work().steps.length > 0 || usageDetail() !== null || contextUsagePair() !== null) {
          <div hlmTrace class="flex flex-col gap-1">
            @for (step of work().steps; track step.id) {
              <div class="flex min-w-0 flex-col">
                <button
                  type="button"
                  hlmTraceLine
                  class="w-full text-left"
                  [status]="stepStatus(step.status)"
                  [attr.aria-expanded]="isStepExpanded(step.id)"
                  [attr.data-slow]="isSlowStep(step) ? 'true' : null"
                  (click)="toggleStep(step.id)"
                  data-testid="receipt-step"
                >
                  <ng-icon hlmTraceIcon [name]="stepIconName(step.kind)" />
                  <span
                    hlmTraceTitle
                    [class.font-mono]="isMachineTarget(step)"
                    [class.text-xs]="isMachineTarget(step)"
                    data-testid="receipt-step-title"
                    >{{ stepTarget(step) }}</span
                  >
                  @if (permissionMark(step, permissions()); as mark) {
                    @switch (mark) {
                      @case ('auto') {
                        <span class="text-xs" data-testid="receipt-mark" i18n>auto</span>
                      }
                      @case ('rejected') {
                        <span class="text-xs" data-testid="receipt-mark" i18n>rejected</span>
                      }
                    }
                  }
                  @if (step.status === 'failed') {
                    <span class="text-destructive" aria-label="Failed" i18n-aria-label>✕</span>
                  }
                  @if (stepDurationLabel(step); as duration) {
                    <span
                      class="ms-auto shrink-0 tabular-nums"
                      [class.text-[var(--attention)]]="isSlowStep(step)"
                      [class.font-medium]="isSlowStep(step)"
                      [class.bg-[var(--attention)]/10]="isSlowStep(step)"
                      [class.rounded]="isSlowStep(step)"
                      [class.px-1.5]="isSlowStep(step)"
                      [attr.data-slow]="isSlowStep(step) ? 'true' : null"
                      data-testid="receipt-step-duration"
                      >{{ duration }}</span
                    >
                  }
                </button>
                @if (isStepExpanded(step.id)) {
                  <app-step-details [step]="step" prefix="receipt-step" />
                }
              </div>
            }
            @if (usageDetail(); as detail) {
              <p
                class="text-muted-foreground pt-1 text-xs tabular-nums"
                data-testid="receipt-usage-detail"
              >
                {{ detail }}
              </p>
            }
            @if (contextUsagePair(); as pair) {
              <p
                class="text-muted-foreground flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 pt-1 text-xs tabular-nums"
                data-testid="receipt-context-usage"
              >
                <span class="whitespace-nowrap">
                  <span i18n>Before Turn</span>: {{ pair.before }}
                </span>
                <span aria-hidden="true">·</span>
                <span class="whitespace-nowrap">
                  <span i18n>Last reported during Turn</span>: {{ pair.after }}
                </span>
              </p>
            }
          </div>
        }

        @if (work().thought !== '' && thoughtSeconds() > 0) {
          <div hlmTrace>
            <div hlmTraceCollapsible>
              <button type="button" hlmTraceCollapsibleTrigger hlmTraceLine>
                <span hlmTraceTitle i18n>Thought {{ thoughtSeconds() }}s</span>
              </button>
              <hlm-trace-collapsible-content class="data-[state=closed]:invisible">
                <p class="whitespace-pre-wrap italic">{{ displayThought() }}</p>
              </hlm-trace-collapsible-content>
            </div>
          </div>
        }

        <ng-content />
      </div>
    </div>
  `,
})
export class Receipt {
  readonly work = input.required<TurnWork>();
  readonly permissions = input.required<ReadonlyArray<ThreadPermission>>();
  readonly turnId = input<TurnId | null>(null);
  readonly comments = input<ReadonlyArray<ComposerDiffComment>>([]);
  readonly canCopy = input(false);
  readonly copied = input(false);
  readonly canResend = input(false);
  readonly canEdit = input(false);
  readonly editLabel = input($localize`Edit`);
  readonly canFork = input(false);
  readonly forking = input(false);
  readonly busy = input(false);
  readonly openFlow = output<void>();
  readonly openDiff = output<void>();
  readonly copyTurn = output<void>();
  readonly resendTurn = output<void>();
  readonly editTurn = output<void>();
  readonly forkTurn = output<void>();
  readonly addComment = output<DiffCommentAddedEvent>();
  readonly editComment = output<DiffPatchCommentEdit>();
  readonly removeComment = output<string>();
  private readonly locale = inject(LOCALE_ID);
  protected readonly expanded = signal(false);
  protected readonly copyLabel = $localize`Copy response`;
  protected readonly copiedLabel = $localize`Copied`;

  /** `Edited N files · 22s` or `N steps · 22s`, quiet and scannable without token/cost noise. */
  protected readonly summaryLine = computed(() => {
    const files = this.files();
    const parts: string[] = [];
    if (files.length > 0) {
      parts.push(
        files.length === 1 ? $localize`Edited 1 file` : $localize`Edited ${files.length} files`,
      );
    } else {
      const steps = this.work().steps.length;
      if (steps > 0) {
        parts.push(steps === 1 ? $localize`1 step` : $localize`${steps} steps`);
      }
    }
    if (this.totalTime() !== '') parts.push(this.totalTime());
    if (parts.length === 0) {
      parts.push($localize`0 steps`);
    }
    return parts.join(' · ');
  });

  protected readonly permissionMark = permissionMark;
  protected readonly isMachineTarget = isMachineStepTarget;

  protected readonly selectedFile = signal<string | null>(null);
  protected readonly expandedSteps = signal<ReadonlySet<StepItem['id']>>(new Set());

  protected readonly files = computed(() =>
    changedFiles(this.work()).map((file) => {
      const name = file.path.split('/').at(-1) ?? file.path;
      return { path: file.path, name, stats: diffStats(file.diff.before, file.diff.after) };
    }),
  );

  protected readonly totalTime = computed(() => {
    const work = this.work();
    return work.endedAt === null ? '' : formatUsageDuration(work.endedAt - work.startedAt);
  });

  protected readonly usageDetail = computed(() =>
    formatTurnUsageDetail(this.work().usage, this.locale),
  );

  protected readonly contextUsagePair = computed(() => {
    const pair = this.work().contextUsage;
    if (pair === undefined) return null;
    return {
      before: formatContextUsageReading(pair.before, this.locale),
      after: formatContextUsageReading(pair.after, this.locale),
    };
  });

  protected readonly displayThought = computed(() =>
    this.work()
      .thought.trim()
      .replace(/\r?\n(?:[\t ]*\r?\n)+/g, '\n'),
  );

  protected readonly thoughtSeconds = computed(() =>
    Math.max(0, Math.round(this.work().thoughtMs / 1000)),
  );

  protected toggleFile(path: string): void {
    this.selectedFile.update((current) => (current === path ? null : path));
  }

  protected isStepExpanded(id: StepItem['id']): boolean {
    return this.expandedSteps().has(id);
  }

  protected toggleStep(id: StepItem['id']): void {
    this.expandedSteps.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected stepDurationMs(step: StepItem): number | null {
    if (step.startedAt === undefined || step.endedAt === undefined) return null;
    return Math.max(0, step.endedAt - step.startedAt);
  }

  protected stepDurationLabel(step: StepItem): string | null {
    const ms = this.stepDurationMs(step);
    return ms === null ? null : formatStepDuration(ms);
  }

  protected isSlowStep(step: StepItem): boolean {
    const ms = this.stepDurationMs(step);
    return ms !== null && ms >= SLOW_STEP_MS;
  }

  protected diffFor(path: string): ReadonlyArray<DiffHunk> {
    const file = changedFiles(this.work()).find((entry) => entry.path === path);
    return file === undefined ? [] : hunksForDiff(file.diff);
  }

  protected commentsFor(path: string): ReadonlyArray<ComposerDiffComment> {
    return commentsForFile(this.comments(), path, this.turnId() ?? undefined);
  }

  protected onAddComment(path: string, submit: DiffPatchCommentSubmit): void {
    const tid = this.turnId();
    this.addComment.emit({
      path,
      ...(tid === null ? {} : { turnId: tid }),
      submit,
    });
  }

  protected readonly stepStatus = traceStepStatus;

  protected readonly stepIconName = stepIconName;
  protected readonly stepTarget = stepTarget;
}
