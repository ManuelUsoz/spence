import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { HlmBadgeImports } from '@ui/badge';
import { HlmInputImports } from '@ui/input';
import { HlmProgressImports } from '@ui/progress';
import {
  triageDiffFiles,
  type DiffTriageBadge,
  type DiffTriageInput,
  type TriagedDiffFile,
} from '../../../shared/pull-requests/diff-triage';
import type { MetaReviewFile, MetaReviewRecord } from '../../../shared/pull-requests/meta-review';

@Component({
  selector: 'app-pr-triage-sidebar',
  imports: [HlmBadgeImports, HlmInputImports, HlmProgressImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'border-border/60 bg-background flex min-h-0 w-60 shrink-0 flex-col border-r',
    'data-testid': 'pr-triage-sidebar',
  },
  template: `
    <div class="border-border/60 space-y-2 border-b p-2.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium" i18n>Files</span>
        <span
          class="text-muted-foreground text-xs tabular-nums"
          data-testid="pr-triage-file-count"
          >{{ filteredCount() }} / {{ files().length }}</span
        >
      </div>
      <div class="space-y-1">
        <div class="flex items-center justify-between gap-2 text-[11px]">
          <span
            class="text-muted-foreground tabular-nums"
            data-testid="pr-triage-progress-label"
            i18n
            >{{ reviewedLines() }} of {{ totalLines() }} lines reviewed</span
          >
        </div>
        <hlm-progress
          class="h-1.5"
          [value]="progressPercent()"
          [max]="100"
          data-testid="pr-triage-progress-bar"
        >
          <hlm-progress-indicator />
        </hlm-progress>
      </div>
      <input
        hlmInput
        type="search"
        class="h-7 w-full text-xs"
        placeholder="Filter files…"
        i18n-placeholder
        aria-label="Filter changed files"
        i18n-aria-label
        data-testid="pr-triage-filter"
        [value]="filterQuery()"
        (input)="filterQuery.set($any($event.target).value)"
      />
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      @if (filteredCount() === 0) {
        <p
          class="text-muted-foreground px-2 py-4 text-center text-xs"
          data-testid="pr-triage-empty"
          i18n
        >
          No matching files.
        </p>
      } @else {
        <div class="space-y-3">
          <!-- Needs review -->
          @if (needsReview().length > 0) {
            <section data-testid="pr-triage-section-needs-review">
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left text-xs font-medium transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-visible:ring-2 active:scale-[0.97]"
                [attr.aria-expanded]="needsReviewOpen()"
                data-testid="pr-triage-group-needs-review"
                (click)="needsReviewOpen.set(!needsReviewOpen())"
              >
                <span class="flex items-center gap-1.5">
                  <span aria-hidden="true">{{ needsReviewOpen() ? '▾' : '▸' }}</span>
                  <span i18n>Needs review</span>
                </span>
                <span class="tabular-nums">{{ needsReview().length }}</span>
              </button>

              @if (needsReviewOpen()) {
                <ul class="mt-1 space-y-0.5">
                  @for (entry of needsReview(); track entry.file.path) {
                    @let active = activeFilePath() === entry.file.path;
                    @let viewed = viewedPaths().has(entry.file.path);
                    <li class="flex items-start gap-1" [class.opacity-60]="viewed">
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground focus-visible:ring-ring mt-1.5 flex size-4 shrink-0 items-center justify-center rounded border text-[10px] transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-visible:ring-2 active:scale-[0.97]"
                        [class]="
                          viewed
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border/80 bg-background'
                        "
                        [attr.aria-pressed]="viewed"
                        [attr.aria-label]="viewedToggleLabel(entry.file.path, viewed)"
                        [attr.data-testid]="'pr-triage-viewed-' + entry.file.path"
                        (click)="toggleFileViewed.emit(entry.file.path)"
                      >
                        @if (viewed) {
                          <span aria-hidden="true">✓</span>
                        }
                      </button>
                      <button
                        type="button"
                        class="focus-visible:ring-ring flex min-w-0 flex-1 flex-col gap-1 rounded-md px-2 py-1.5 text-left transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-visible:ring-2 active:scale-[0.97]"
                        [class]="active ? 'bg-accent/70 text-foreground' : 'hover:bg-accent/40'"
                        [attr.aria-current]="active ? 'true' : null"
                        [attr.data-testid]="'pr-triage-file-' + entry.file.path"
                        [title]="entry.file.path"
                        (click)="selectFile.emit(entry.file.path)"
                      >
                        <span class="truncate font-mono text-xs font-normal">{{
                          fileName(entry.file.path)
                        }}</span>
                        @if (dirName(entry.file.path); as dir) {
                          <span
                            class="text-muted-foreground truncate font-mono text-[11px] font-normal"
                            >{{ dir }}</span
                          >
                        }
                        <div class="flex items-center justify-between gap-1.5">
                          <span class="flex items-center gap-1">
                            @if (entry.badge; as badge) {
                              <span
                                hlmBadge
                                variant="secondary"
                                class="px-1.5 py-0 text-[10px] font-normal"
                                [attr.data-testid]="'pr-triage-badge-' + badge"
                                >{{ badgeLabel(badge) }}</span
                              >
                            }
                            @if (isTooLarge(entry.file.path)) {
                              <span
                                hlmBadge
                                variant="outline"
                                class="px-1.5 py-0 text-[10px] font-normal"
                                data-testid="pr-triage-badge-too-large"
                                i18n
                                >Too large</span
                              >
                            }
                          </span>
                          <span class="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                            <span class="text-diff-add">+{{ entry.file.additions }}</span>
                            <span class="text-diff-del">−{{ entry.file.deletions }}</span>
                          </span>
                        </div>
                      </button>
                    </li>
                  }
                </ul>
              }
            </section>
          }

          <!-- Safe to skim -->
          @if (safeToSkim().length > 0) {
            <section data-testid="pr-triage-section-safe-to-skim">
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left text-xs font-medium transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-visible:ring-2 active:scale-[0.97]"
                [attr.aria-expanded]="safeToSkimOpen()"
                data-testid="pr-triage-group-safe-to-skim"
                (click)="safeToSkimOpen.set(!safeToSkimOpen())"
              >
                <span class="flex items-center gap-1.5">
                  <span aria-hidden="true">{{ safeToSkimOpen() ? '▾' : '▸' }}</span>
                  <span i18n>Safe to skim</span>
                </span>
                <span class="tabular-nums">{{ safeToSkim().length }}</span>
              </button>

              @if (safeToSkimOpen()) {
                <ul class="mt-1 space-y-0.5">
                  @for (entry of safeToSkim(); track entry.file.path) {
                    @let active = activeFilePath() === entry.file.path;
                    @let viewed = viewedPaths().has(entry.file.path);
                    <li class="flex items-start gap-1" [class.opacity-60]="viewed">
                      <button
                        type="button"
                        class="text-muted-foreground hover:text-foreground focus-visible:ring-ring mt-1.5 flex size-4 shrink-0 items-center justify-center rounded border text-[10px] transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-visible:ring-2 active:scale-[0.97]"
                        [class]="
                          viewed
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border/80 bg-background'
                        "
                        [attr.aria-pressed]="viewed"
                        [attr.aria-label]="viewedToggleLabel(entry.file.path, viewed)"
                        [attr.data-testid]="'pr-triage-viewed-' + entry.file.path"
                        (click)="toggleFileViewed.emit(entry.file.path)"
                      >
                        @if (viewed) {
                          <span aria-hidden="true">✓</span>
                        }
                      </button>
                      <button
                        type="button"
                        class="focus-visible:ring-ring flex min-w-0 flex-1 flex-col gap-1 rounded-md px-2 py-1.5 text-left transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-visible:ring-2 active:scale-[0.97]"
                        [class]="active ? 'bg-accent/70 text-foreground' : 'hover:bg-accent/40'"
                        [attr.aria-current]="active ? 'true' : null"
                        [attr.data-testid]="'pr-triage-file-' + entry.file.path"
                        [title]="entry.file.path"
                        (click)="selectFile.emit(entry.file.path)"
                      >
                        <span class="truncate font-mono text-xs font-normal">{{
                          fileName(entry.file.path)
                        }}</span>
                        @if (dirName(entry.file.path); as dir) {
                          <span
                            class="text-muted-foreground truncate font-mono text-[11px] font-normal"
                            >{{ dir }}</span
                          >
                        }
                        <div class="flex items-center justify-between gap-1.5">
                          <span class="flex items-center gap-1">
                            @if (entry.badge; as badge) {
                              <span
                                hlmBadge
                                variant="outline"
                                class="px-1.5 py-0 text-[10px] font-normal"
                                [attr.data-testid]="'pr-triage-badge-' + badge"
                                >{{ badgeLabel(badge) }}</span
                              >
                            }
                          </span>
                          <span class="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                            <span class="text-diff-add">+{{ entry.file.additions }}</span>
                            <span class="text-diff-del">−{{ entry.file.deletions }}</span>
                          </span>
                        </div>
                      </button>
                    </li>
                  }
                </ul>
              }
            </section>
          }
        </div>
      }
    </div>
  `,
})
export class PrTriageSidebar {
  readonly files = input.required<ReadonlyArray<DiffTriageInput>>();
  readonly activeFilePath = input<string | null>(null);
  readonly metaReview = input<MetaReviewRecord | null>(null);
  readonly viewedPaths = input<ReadonlySet<string>>(new Set());
  readonly selectFile = output<string>();
  readonly toggleFileViewed = output<string>();

  protected readonly filterQuery = signal('');
  protected readonly needsReviewOpen = signal(true);
  protected readonly safeToSkimOpen = signal(true);

  private readonly metaFileMap = computed(() => {
    const map = new Map<string, MetaReviewFile>();
    const record = this.metaReview();
    if (record !== null) {
      for (const file of record.files) {
        map.set(file.path, file);
      }
    }
    return map;
  });

  protected readonly totalLines = computed(() =>
    this.files().reduce((sum, f) => sum + f.additions + f.deletions, 0),
  );

  protected readonly reviewedLines = computed(() => {
    const viewed = this.viewedPaths();
    return this.files().reduce(
      (sum, f) => (viewed.has(f.path) ? sum + f.additions + f.deletions : sum),
      0,
    );
  });

  protected readonly progressPercent = computed(() => {
    const total = this.totalLines();
    if (total === 0) {
      const files = this.files();
      if (files.length === 0) return 0;
      const viewedCount = files.filter((f) => this.viewedPaths().has(f.path)).length;
      return Math.round((viewedCount / files.length) * 100);
    }
    return Math.round((this.reviewedLines() / total) * 100);
  });

  protected viewedToggleLabel(path: string, viewed: boolean): string {
    return viewed
      ? $localize`Unmark ${path}:filePath: as viewed`
      : $localize`Mark ${path}:filePath: as viewed`;
  }

  private readonly filteredFiles = computed(() => {
    const q = this.filterQuery().trim().toLowerCase();
    const all = this.files();
    if (q.length === 0) return all;
    return all.filter((f) => f.path.toLowerCase().includes(q));
  });

  private readonly triaged = computed(() => {
    const base = triageDiffFiles(this.filteredFiles());
    const metaMap = this.metaFileMap();
    if (metaMap.size === 0) return base;

    const needsReview: Array<TriagedDiffFile<DiffTriageInput>> = [];
    const safeToSkim: Array<TriagedDiffFile<DiffTriageInput>> = [];
    for (const entry of [...base.needsReview, ...base.safeToSkim]) {
      const override = metaMap.get(entry.file.path)?.priority;
      const effectiveGroup = override ?? entry.group;
      const updated: TriagedDiffFile<DiffTriageInput> = { ...entry, group: effectiveGroup };
      if (effectiveGroup === 'safe-to-skim') {
        safeToSkim.push(updated);
      } else {
        needsReview.push(updated);
      }
    }
    return { needsReview, safeToSkim };
  });

  protected readonly needsReview = computed(() => this.triaged().needsReview);
  protected readonly safeToSkim = computed(() => this.triaged().safeToSkim);
  protected readonly filteredCount = computed(() => this.filteredFiles().length);

  protected isTooLarge(path: string): boolean {
    return this.metaFileMap().get(path)?.skippedReason === 'too-large';
  }

  protected fileName(path: string): string {
    const normalized = path.replace(/\\/g, '/');
    const idx = normalized.lastIndexOf('/');
    return idx === -1 ? normalized : normalized.slice(idx + 1);
  }

  protected dirName(path: string): string | null {
    const normalized = path.replace(/\\/g, '/');
    const idx = normalized.lastIndexOf('/');
    return idx === -1 ? null : normalized.slice(0, idx);
  }

  protected badgeLabel(badge: DiffTriageBadge): string {
    switch (badge) {
      case 'lockfile':
        return $localize`lockfile`;
      case 'snapshot':
        return $localize`snapshot`;
      case 'rename-only':
        return $localize`rename only`;
      case 'generated':
        return $localize`generated`;
      case 'binary':
        return $localize`binary`;
      case 'test':
        return $localize`test`;
    }
  }
}
