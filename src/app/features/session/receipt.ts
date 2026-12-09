import { DiffPatch, type DiffHunk, type DiffLineAnchor } from '@ui/diff';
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
import { formatTurnUsageDetail, formatTurnUsageSummary } from './context-budget';
import {
  commentsForFile,
  type InlineReviewComment,
  type InlineReviewCommentDraft,
} from './diff-review';
import { StepDetails } from './step-details';
import {
  changedFiles,
  diffStats,
  formatElapsed,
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

/** The finished Turn folded into a Receipt: changed files, Steps, Thought and total time. */
@Component({
  selector: 'app-receipt',
  imports: [NgIcon, HlmButtonImports, HlmTraceImports, DiffPatch, StepDetails],
  providers: [provideIcons(threadIcons)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2 text-sm', 'data-testid': 'receipt' },
  template: `
    <div class="flex w-fit max-w-full items-center gap-1">
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground flex min-w-0 items-center gap-1 text-[13px] tabular-nums"
        data-testid="receipt-summary"
        [attr.aria-expanded]="expanded()"
        (click)="expanded.set(!expanded())"
      >
        <span class="truncate">{{ summaryLine() }}</span>
        <span aria-hidden="true" class="transition-transform" [class.rotate-90]="expanded()"
          >›</span
        >
      </button>
      <button
        hlmBtn
        type="button"
        variant="ghost"
        size="icon-sm"
        class="text-muted-foreground hover:text-foreground size-6 shrink-0"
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
    </div>

    <div class="flex flex-col gap-2" data-testid="receipt-details" [hidden]="!expanded()">
      @if (files().length > 0) {
        <div class="flex flex-wrap gap-2">
          @for (file of files(); track file.path) {
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              class="font-mono text-xs font-normal"
              [class.ring-primary]="selectedFile() === file.path"
              (click)="toggleFile(file.path)"
              [attr.aria-expanded]="selectedFile() === file.path"
            >
              {{ file.name }}
              <span class="tabular-nums text-muted-foreground">
                +{{ file.stats.added }} −{{ file.stats.removed }}
              </span>
              @if (commentCountFor(file.path) > 0) {
                <span
                  class="bg-primary/15 text-primary shrink-0 rounded-full px-1.5 font-sans text-[11px] whitespace-nowrap tabular-nums"
                  data-testid="receipt-file-comment-count"
                >
                  {{ commentCountFor(file.path) }}
                </span>
              }
            </button>
          }
        </div>
      }

      @if (selectedFile(); as path) {
        <div class="flex flex-col gap-2" data-testid="file-diff">
          <app-diff-patch
            [hunks]="diffFor(path)"
            [commentable]="true"
            [comments]="commentsForSelectedFile()"
            (commentAdded)="onDiffCommentAdded(path, $event)"
            (commentRemoved)="reviewCommentRemoved.emit($event)"
          />
          @if (receiptCommentCount() > 0) {
            <div
              class="border-border/60 bg-tray/70 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs"
              data-testid="receipt-review-bar"
            >
              <span class="text-muted-foreground tabular-nums" i18n>
                {receiptCommentCount(), plural,
                  =1 {1 review comment}
                  other {{{ receiptCommentCount() }} review comments}
                }
              </span>
              <button
                hlmBtn
                type="button"
                variant="secondary"
                size="sm"
                class="h-6 px-2.5 text-xs font-normal"
                data-testid="receipt-send-review"
                (click)="insertReviewComments.emit()"
                i18n
              >
                Add to Composer
              </button>
            </div>
          }
        </div>
      }

      <div hlmTrace>
        <div
          hlmTraceCollapsible
          [expanded]="stepsExpanded()"
          (expandedChange)="stepsExpanded.set($event)"
        >
          <button type="button" hlmTraceCollapsibleTrigger hlmTraceLine>
            <span hlmTraceTitle i18n>
              {work().steps.length, plural, =1 {1 step} other {{{ work().steps.length }} steps}}
            </span>
            <span hlmTraceDescription class="tabular-nums">{{ totalTime() }}</span>
            @if (usageSummary(); as summary) {
              <span hlmTraceDescription class="tabular-nums" data-testid="receipt-usage">
                · {{ summary }}
              </span>
            }
          </button>
          <hlm-trace-collapsible-content
            class="data-[state=closed]:invisible"
            contentInnerClasses="flex flex-col gap-1"
          >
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
          </hlm-trace-collapsible-content>
        </div>
      </div>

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
  `,
})
export class Receipt {
  readonly work = input.required<TurnWork>();
  readonly permissions = input.required<ReadonlyArray<ThreadPermission>>();
  readonly reviewComments = input<ReadonlyArray<InlineReviewComment>>([]);
  readonly openFlow = output<void>();
  readonly reviewCommentAdded = output<InlineReviewCommentDraft>();
  readonly reviewCommentRemoved = output<string>();
  readonly insertReviewComments = output<void>();
  private readonly locale = inject(LOCALE_ID);
  protected readonly expanded = signal(false);

  /** `N files +a −d · steps · time · tokens · cost`, the whole Turn ending in one line. */
  protected readonly summaryLine = computed(() => {
    const files = this.files();
    const parts: string[] = [];
    if (files.length > 0) {
      const added = files.reduce((sum, file) => sum + file.stats.added, 0);
      const removed = files.reduce((sum, file) => sum + file.stats.removed, 0);
      parts.push(
        (files.length === 1 ? $localize`1 file` : $localize`${files.length} files`) +
          ` +${added} −${removed}`,
      );
    }
    const steps = this.work().steps.length;
    parts.push(steps === 1 ? $localize`1 step` : $localize`${steps} steps`);
    if (this.totalTime() !== '') parts.push(this.totalTime());
    const usage = this.usageSummary();
    if (usage) parts.push(usage);
    return parts.join(' · ');
  });

  protected readonly permissionMark = permissionMark;
  protected readonly isMachineTarget = isMachineStepTarget;

  protected readonly selectedFile = signal<string | null>(null);
  protected readonly expandedSteps = signal<ReadonlySet<StepItem['id']>>(new Set());
  /** Workflow Steps are part of the Turn's Receipt like any other Step: quiet and folded until opened. */
  protected readonly stepsExpanded = signal(false);

  protected readonly files = computed(() =>
    changedFiles(this.work()).map((file) => {
      const name = file.path.split('/').at(-1) ?? file.path;
      return { path: file.path, name, stats: diffStats(file.diff.before, file.diff.after) };
    }),
  );

  protected readonly commentsForSelectedFile = computed(() => {
    const path = this.selectedFile();
    return path === null ? [] : commentsForFile(this.reviewComments(), path);
  });

  protected readonly receiptCommentCount = computed(() => {
    const paths = new Set(this.files().map((file) => file.path));
    return this.reviewComments().filter((comment) => paths.has(comment.path)).length;
  });

  protected commentCountFor(path: string): number {
    return this.reviewComments().filter((comment) => comment.path === path).length;
  }

  protected onDiffCommentAdded(
    path: string,
    event: { readonly anchor: DiffLineAnchor; readonly body: string },
  ): void {
    this.reviewCommentAdded.emit({
      path,
      side: event.anchor.side,
      line: event.anchor.line,
      lineKind: event.anchor.kind,
      lineText: event.anchor.text,
      body: event.body,
    });
  }

  protected readonly totalTime = computed(() => {
    const work = this.work();
    return work.endedAt === null ? '' : formatElapsed(work.endedAt - work.startedAt);
  });

  protected readonly usageSummary = computed(() =>
    formatTurnUsageSummary(this.work().usage, this.locale),
  );

  protected readonly usageDetail = computed(() =>
    formatTurnUsageDetail(this.work().usage, this.locale),
  );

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

  protected readonly stepStatus = traceStepStatus;

  protected readonly stepIconName = stepIconName;
  protected readonly stepTarget = stepTarget;
}
