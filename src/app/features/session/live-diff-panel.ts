import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import { DiffPatch, type DiffLineAnchor } from '@ui/diff';
import {
  commentsForFile,
  type InlineReviewComment,
  type InlineReviewCommentDraft,
} from './diff-review';
import { hunksForDiff, latestEditedFilePath, touchedFiles, type TurnWork } from './thread';

/**
 * Toggleable live follow-along diff panel pinned above the Composer/Dock so developers
 * can watch edits land mid-Turn and use `Steer` early.
 */
@Component({
  selector: 'app-live-diff-panel',
  imports: [HlmButtonImports, DiffPatch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      class="border-border/70 bg-card flex flex-col overflow-hidden rounded-xl border shadow-xs"
      data-testid="live-diff-panel"
    >
      <header
        class="border-border/60 flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
      >
        <div class="flex min-w-0 items-center gap-2">
          <span class="font-medium text-foreground" i18n>Files touched this Turn</span>
          <span class="text-muted-foreground tabular-nums">
            {{ files().length }}
            @if (totals().added > 0 || totals().removed > 0) {
              · <span class="text-[var(--diff-add)]">+{{ totals().added }}</span>
              <span class="text-[var(--diff-del)]"> −{{ totals().removed }}</span>
            }
          </span>
          @if (!running()) {
            <span class="text-muted-foreground text-[11px]" i18n>· Turn finished</span>
          }
        </div>
        <div class="flex shrink-0 items-center gap-1">
          @if (reviewComments().length > 0) {
            <button
              hlmBtn
              type="button"
              variant="secondary"
              size="sm"
              class="h-6 px-2 text-xs font-normal tabular-nums"
              data-testid="live-diff-send-review"
              (click)="insertReviewComments.emit()"
              i18n
            >
              Add review ({{ reviewComments().length }})
            </button>
          }
          <button
            hlmBtn
            type="button"
            [variant]="autoFollow() ? 'secondary' : 'ghost'"
            size="sm"
            class="h-6 px-2 text-xs font-normal"
            [attr.aria-pressed]="autoFollow()"
            data-testid="live-diff-follow-toggle"
            (click)="toggleAutoFollow()"
            i18n
          >
            Follow latest
          </button>
          @if (running() && steeringSupported()) {
            <button
              hlmBtn
              type="button"
              variant="outline"
              size="sm"
              class="h-6 px-2 text-xs font-normal"
              data-testid="live-diff-steer"
              (click)="steer.emit()"
              i18n
            >
              Steer
            </button>
          }
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground size-6"
            aria-label="Close live diff"
            i18n-aria-label
            data-testid="live-diff-close"
            (click)="closed.emit()"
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

      <div
        class="border-border/60 flex items-center gap-1 overflow-x-auto border-b px-2.5 py-1.5"
        role="tablist"
        aria-label="Touched files"
        i18n-aria-label
      >
        @for (file of files(); track file.path) {
          <button
            type="button"
            role="tab"
            hlmBtn
            [variant]="activeFilePath() === file.path ? 'secondary' : 'ghost'"
            size="sm"
            class="h-6 shrink-0 gap-1.5 px-2 font-mono text-xs font-normal"
            [attr.aria-selected]="activeFilePath() === file.path"
            [attr.title]="file.path"
            data-testid="live-diff-file-tab"
            (click)="selectFile(file.path)"
          >
            <span>{{ file.name }}</span>
            @if (file.stats; as stats) {
              <span class="text-muted-foreground tabular-nums text-[11px]">
                +{{ stats.added }} −{{ stats.removed }}
              </span>
            }
            @if (commentCountFor(file.path) > 0) {
              <span
                class="bg-primary/15 text-primary shrink-0 rounded-full px-1.5 font-sans text-[11px] whitespace-nowrap tabular-nums"
                data-testid="live-diff-file-comment-count"
              >
                {{ commentCountFor(file.path) }}
              </span>
            }
          </button>
        }
      </div>

      @if (activeHunks(); as hunks) {
        <div class="max-h-72 overflow-auto p-2" data-testid="live-diff-patch">
          <app-diff-patch
            [hunks]="hunks"
            [commentable]="true"
            [comments]="commentsForActiveFile()"
            (commentAdded)="onDiffCommentAdded($event)"
            (commentRemoved)="reviewCommentRemoved.emit($event)"
          />
        </div>
      }
    </section>
  `,
})
export class LiveDiffPanel {
  readonly work = input.required<TurnWork>();
  readonly running = input<boolean>(true);
  readonly steeringSupported = input<boolean>(false);
  readonly reviewComments = input<ReadonlyArray<InlineReviewComment>>([]);
  readonly closed = output<void>();
  readonly steer = output<void>();
  readonly reviewCommentAdded = output<InlineReviewCommentDraft>();
  readonly reviewCommentRemoved = output<string>();
  readonly insertReviewComments = output<void>();

  protected readonly autoFollow = signal(true);
  private readonly manualFilePath = signal<string | null>(null);

  protected readonly files = computed(() =>
    touchedFiles(this.work()).filter((file) => file.diff !== null),
  );

  protected readonly totals = computed(() => {
    let added = 0;
    let removed = 0;
    for (const file of this.files()) {
      if (file.stats !== null) {
        added += file.stats.added;
        removed += file.stats.removed;
      }
    }
    return { added, removed };
  });

  protected readonly activeFilePath = computed(() => {
    const list = this.files();
    if (list.length === 0) return null;
    if (this.autoFollow()) {
      const latest = latestEditedFilePath(this.work());
      if (latest !== null && list.some((file) => file.path === latest)) return latest;
      return list.at(-1)?.path ?? null;
    }
    const manual = this.manualFilePath();
    if (manual !== null && list.some((file) => file.path === manual)) return manual;
    return list.at(-1)?.path ?? null;
  });

  protected readonly activeHunks = computed(() => {
    const path = this.activeFilePath();
    if (path === null) return null;
    const entry = this.files().find((file) => file.path === path);
    return entry?.diff ? hunksForDiff(entry.diff) : null;
  });

  protected readonly commentsForActiveFile = computed(() => {
    const path = this.activeFilePath();
    return path === null ? [] : commentsForFile(this.reviewComments(), path);
  });

  protected commentCountFor(path: string): number {
    return this.reviewComments().filter((comment) => comment.path === path).length;
  }

  protected onDiffCommentAdded(event: {
    readonly anchor: DiffLineAnchor;
    readonly body: string;
  }): void {
    const path = this.activeFilePath();
    if (path === null) return;
    this.reviewCommentAdded.emit({
      path,
      side: event.anchor.side,
      line: event.anchor.line,
      lineKind: event.anchor.kind,
      lineText: event.anchor.text,
      body: event.body,
    });
  }

  protected selectFile(path: string): void {
    this.manualFilePath.set(path);
    this.autoFollow.set(false);
  }

  protected toggleAutoFollow(): void {
    this.autoFollow.update((current) => !current);
  }
}
