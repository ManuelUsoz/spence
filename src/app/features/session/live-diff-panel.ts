import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import { DiffPatch, type DiffPatchCommentEdit, type DiffPatchCommentSubmit } from '@ui/diff';
import type { ComposerDiffComment, TurnId } from '../../../shared/sessions/sessions.rpc';
import { commentsForFile } from './diff-comments';
import {
  hunksForDiff,
  latestEditedFilePath,
  sessionTotalFiles,
  touchedFiles,
  type SessionDiffTurn,
  type TouchedFile,
  type TurnWork,
} from './thread';

export type DiffViewScope = 'turn' | 'session';

export interface DiffCommentAddedEvent {
  readonly path: string;
  readonly turnId?: TurnId;
  readonly submit: DiffPatchCommentSubmit;
}

/**
 * Toggleable follow-along and review diff panel pinned above the Composer/Dock.
 * Supports inspecting a single Turn's diff (with Turn stepping) or the cumulative Session total diff,
 * and anchoring inline review comments on specific lines.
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
        class="border-border/60 flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
      >
        <div class="flex min-w-0 items-center gap-2">
          <div
            class="bg-muted/70 inline-flex shrink-0 items-center rounded-lg p-0.5"
            role="tablist"
            aria-label="Diff scope"
            i18n-aria-label
          >
            <button
              type="button"
              role="tab"
              class="focus-visible:ring-ring rounded-md px-2 py-0.5 text-xs font-medium transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-visible:ring-2 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              [class]="
                scope() === 'turn'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              "
              [attr.aria-selected]="scope() === 'turn'"
              data-testid="live-diff-scope-turn"
              (click)="setScope('turn')"
              i18n
            >
              Turn
            </button>
            <button
              type="button"
              role="tab"
              class="focus-visible:ring-ring rounded-md px-2 py-0.5 text-xs font-medium transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none focus-visible:ring-2 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              [class]="
                scope() === 'session'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              "
              [attr.aria-selected]="scope() === 'session'"
              data-testid="live-diff-scope-session"
              (click)="setScope('session')"
              i18n
            >
              Session
            </button>
          </div>

          @if (scope() === 'turn' && turns().length > 1 && activeTurn(); as turn) {
            <div class="flex shrink-0 items-center gap-0.5" data-testid="live-diff-turn-stepper">
              <button
                hlmBtn
                type="button"
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground size-5 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100"
                [disabled]="activeTurnIndex() <= 0"
                aria-label="Previous Turn"
                i18n-aria-label
                data-testid="live-diff-prev-turn"
                (click)="stepTurn(-1)"
              >
                ‹
              </button>
              <span class="text-foreground px-1 text-xs font-medium tabular-nums" i18n>
                Turn {{ turn.turnNumber }}
              </span>
              <button
                hlmBtn
                type="button"
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground size-5 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100"
                [disabled]="activeTurnIndex() >= turns().length - 1"
                aria-label="Next Turn"
                i18n-aria-label
                data-testid="live-diff-next-turn"
                (click)="stepTurn(1)"
              >
                ›
              </button>
            </div>
          }

          <span class="text-muted-foreground tabular-nums">
            <ng-container i18n>{files().length, plural,
              =1 {1 file}
              other {{{ files().length }} files}
            }</ng-container>
            @if (totals().added > 0 || totals().removed > 0) {
              · <span class="text-[var(--diff-add)]">+{{ totals().added }}</span>
              <span class="text-[var(--diff-del)]"> −{{ totals().removed }}</span>
            }
          </span>
          @if (scope() === 'turn' && !activeTurnRunning()) {
            <span class="text-muted-foreground text-[11px]" i18n>· Turn finished</span>
          }
        </div>
        <div class="flex shrink-0 items-center gap-1">
          @if (comments().length > 0) {
            <button
              hlmBtn
              type="button"
              size="sm"
              class="h-6 px-2 text-xs font-medium tabular-nums transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              [disabled]="!canSendComments()"
              data-testid="live-diff-send-comments"
              (click)="sendComments.emit()"
              i18n
            >
              {comments().length, plural,
                =1 {Send 1 comment}
                other {Send {{ comments().length }} comments}
              }
            </button>
          }
          @if (scope() === 'turn') {
            <button
              hlmBtn
              type="button"
              [variant]="autoFollow() ? 'secondary' : 'ghost'"
              size="sm"
              class="h-6 px-2 text-xs font-normal transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              [attr.aria-pressed]="autoFollow()"
              data-testid="live-diff-follow-toggle"
              (click)="toggleAutoFollow()"
              i18n
            >
              Follow latest
            </button>
          }
          @if (running() && steeringSupported()) {
            <button
              hlmBtn
              type="button"
              variant="outline"
              size="sm"
              class="h-6 px-2 text-xs font-normal transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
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
            class="text-muted-foreground size-6 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100"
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
          @let commentCount = fileCommentCount(file.path);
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
            <span class="max-w-44 truncate">{{ file.name }}</span>
            @if (file.stats; as stats) {
              <span class="text-muted-foreground tabular-nums text-[11px]">
                +{{ stats.added }} −{{ stats.removed }}
              </span>
            }
            @if (commentCount > 0) {
              <span
                class="bg-primary/15 text-primary rounded-full px-1.5 font-sans text-[10px] font-medium tabular-nums"
                data-testid="live-diff-file-comment-count"
                >{{ commentCount }}</span
              >
            }
          </button>
        }
      </div>

      @if (activeHunks(); as hunks) {
        <div class="max-h-72 overflow-auto p-2" data-testid="live-diff-patch">
          <app-diff-patch
            [hunks]="hunks"
            [commentable]="true"
            [comments]="activeFileComments()"
            (addComment)="onAddComment($event)"
            (editComment)="editComment.emit($event)"
            (removeComment)="removeComment.emit($event)"
          />
        </div>
      } @else if (files().length === 0) {
        <p class="text-muted-foreground px-3 py-4 text-xs" data-testid="live-diff-empty" i18n>
          No net file changes in this view.
        </p>
      }
    </section>
  `,
})
export class LiveDiffPanel {
  readonly turns = input<ReadonlyArray<SessionDiffTurn>>([]);
  readonly work = input<TurnWork | null>(null);
  readonly selectedTurnId = input<TurnId | null>(null);
  readonly running = input<boolean>(false);
  readonly steeringSupported = input<boolean>(false);
  readonly comments = input<ReadonlyArray<ComposerDiffComment>>([]);
  readonly canSendComments = input<boolean>(false);

  readonly closed = output<void>();
  readonly steer = output<void>();
  readonly selectedTurnChange = output<TurnId>();
  readonly addComment = output<DiffCommentAddedEvent>();
  readonly editComment = output<DiffPatchCommentEdit>();
  readonly removeComment = output<string>();
  readonly sendComments = output<void>();

  protected readonly scope = signal<DiffViewScope>('turn');
  protected readonly autoFollow = signal(true);
  private readonly manualFilePath = signal<string | null>(null);
  private readonly manualTurnId = signal<TurnId | null>(null);

  protected readonly activeTurn = computed((): SessionDiffTurn | null => {
    const list = this.turns();
    if (list.length === 0) return null;
    if (this.autoFollow()) {
      const runningTurn = list.find((t) => t.running);
      if (runningTurn !== undefined) return runningTurn;
    }
    const chosenId = this.manualTurnId() ?? this.selectedTurnId();
    if (chosenId !== null) {
      const found = list.find((t) => t.turnId === chosenId);
      if (found !== undefined) return found;
    }
    return list.at(-1) ?? null;
  });

  protected readonly activeTurnIndex = computed(() => {
    const current = this.activeTurn();
    if (current === null) return -1;
    return this.turns().findIndex((t) => t.turnId === current.turnId);
  });

  protected readonly activeTurnRunning = computed(() => {
    const turn = this.activeTurn();
    if (turn !== null) return turn.running;
    return this.running();
  });

  private readonly activeWork = computed((): TurnWork | null => {
    const turn = this.activeTurn();
    if (turn !== null) return turn.work;
    return this.work();
  });

  protected readonly files = computed((): ReadonlyArray<TouchedFile> => {
    if (this.scope() === 'session') {
      const list = this.turns();
      if (list.length > 0) return sessionTotalFiles(list);
    }
    const w = this.activeWork();
    if (w === null) return [];
    return touchedFiles(w).filter((file) => file.diff !== null);
  });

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
    if (this.scope() === 'turn' && this.autoFollow()) {
      const w = this.activeWork();
      const latest = w === null ? null : latestEditedFilePath(w);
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

  protected readonly activeFileComments = computed(() => {
    const path = this.activeFilePath();
    if (path === null) return [];
    const turnId = this.scope() === 'turn' ? this.activeTurn()?.turnId : undefined;
    return commentsForFile(this.comments(), path, turnId);
  });

  protected fileCommentCount(path: string): number {
    const turnId = this.scope() === 'turn' ? this.activeTurn()?.turnId : undefined;
    return commentsForFile(this.comments(), path, turnId).length;
  }

  protected setScope(next: DiffViewScope): void {
    this.scope.set(next);
  }

  protected stepTurn(delta: -1 | 1): void {
    const list = this.turns();
    const nextIndex = this.activeTurnIndex() + delta;
    const target = list[nextIndex];
    if (target === undefined) return;
    this.manualTurnId.set(target.turnId);
    this.autoFollow.set(false);
    this.selectedTurnChange.emit(target.turnId);
  }

  protected selectFile(path: string): void {
    this.manualFilePath.set(path);
    this.autoFollow.set(false);
  }

  protected toggleAutoFollow(): void {
    this.autoFollow.update((current) => !current);
    if (this.autoFollow()) {
      this.manualTurnId.set(null);
    }
  }

  protected onAddComment(submit: DiffPatchCommentSubmit): void {
    const path = this.activeFilePath();
    if (path === null) return;
    const turnId = this.scope() === 'turn' ? this.activeTurn()?.turnId : undefined;
    this.addComment.emit({
      path,
      ...(turnId === undefined ? {} : { turnId }),
      submit,
    });
  }
}
