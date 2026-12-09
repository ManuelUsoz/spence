import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import type { DiffHunk, DiffLine, DiffLineAnchor, DiffLineComment } from './diff-model';
import { toSplitRows } from './diff-split';

const anchorKey = (side: 'old' | 'new', line: number): string => `${side}:${line}`;

@Component({
  selector: 'app-diff-patch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="border-border/60 bg-card overflow-hidden rounded-xl border">
      @for (hunk of hunks(); track $index) {
        <div
          class="bg-tray text-muted-foreground border-border/60 border-b px-3 py-1 font-mono text-[11px]"
        >
          {{ hunk.header }}
        </div>
        <div class="overflow-x-auto py-1 font-mono text-xs leading-5">
          @if (mode() === 'split') {
            <div class="grid min-w-max grid-cols-2">
              @for (row of splitRows(hunk); track $index) {
                <div
                  class="flex whitespace-pre"
                  [class]="row.left ? lineClass(row.left) : ''"
                  data-testid="diff-split-left"
                >
                  <span
                    class="text-muted-foreground w-10 shrink-0 pr-2.5 text-right select-none"
                    aria-hidden="true"
                    >{{ row.left?.oldLine ?? row.left?.newLine }}</span
                  >
                  <span class="w-3.5 shrink-0 select-none" aria-hidden="true">{{
                    row.left ? linePrefix(row.left) : ''
                  }}</span>
                  <span>{{ row.left?.text }}</span>
                </div>
                <div
                  class="border-border/60 flex border-l whitespace-pre"
                  [class]="row.right ? lineClass(row.right) : ''"
                  data-testid="diff-split-right"
                >
                  <span
                    class="text-muted-foreground w-10 shrink-0 pr-2.5 text-right select-none"
                    aria-hidden="true"
                    >{{ row.right?.newLine ?? row.right?.oldLine }}</span
                  >
                  <span class="w-3.5 shrink-0 select-none" aria-hidden="true">{{
                    row.right ? linePrefix(row.right) : ''
                  }}</span>
                  <span>{{ row.right?.text }}</span>
                </div>
              }
            </div>
          } @else {
            <div class="min-w-max">
              @for (line of hunk.lines; track $index) {
                @let anchor = anchorForLine(line);
                @let lineComments = anchor ? commentsFor(anchor.side, anchor.line) : [];
                @let isComposing =
                  anchor !== null &&
                  activeAnchor() !== null &&
                  activeAnchor()?.side === anchor.side &&
                  activeAnchor()?.line === anchor.line;
                <div
                  class="group flex items-start whitespace-pre"
                  [class]="lineClass(line)"
                  data-testid="diff-line"
                >
                  @if (commentable()) {
                    <span class="flex w-6 shrink-0 items-center justify-center select-none">
                      @if (anchor !== null) {
                        <button
                          type="button"
                          class="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring flex size-4 items-center justify-center rounded font-sans text-xs opacity-0 transition-[opacity,transform] active:scale-[0.97] group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none"
                          [class.opacity-100]="isComposing || lineComments.length > 0"
                          [attr.aria-label]="'Comment on line ' + anchor.line"
                          data-testid="diff-line-comment-trigger"
                          (click)="openComposer(anchor)"
                        >
                          +
                        </button>
                      }
                    </span>
                  }
                  <span
                    class="text-muted-foreground w-10 shrink-0 pr-2.5 text-right select-none tabular-nums"
                    aria-hidden="true"
                    >{{ line.oldLine }}</span
                  >
                  <span
                    class="text-muted-foreground w-10 shrink-0 pr-2.5 text-right select-none tabular-nums"
                    aria-hidden="true"
                    >{{ line.newLine }}</span
                  >
                  <span class="w-3.5 shrink-0 select-none" aria-hidden="true">{{
                    linePrefix(line)
                  }}</span>
                  <span>{{ line.text }}</span>
                </div>

                @if (commentable() && lineComments.length > 0) {
                  <div
                    class="border-border/60 bg-muted/40 flex flex-col gap-1.5 border-y px-3 py-2 font-sans text-xs whitespace-normal"
                    data-testid="diff-line-comments"
                  >
                    @for (comment of lineComments; track comment.id) {
                      <div
                        class="bg-card border-border/60 flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5"
                        data-testid="diff-line-comment"
                      >
                        <p class="text-foreground min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                          {{ comment.body }}
                        </p>
                        <button
                          type="button"
                          class="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring flex size-5 shrink-0 items-center justify-center rounded transition-[color,background-color,transform] active:scale-[0.97] focus-visible:ring-2 focus-visible:outline-none"
                          aria-label="Remove comment"
                          i18n-aria-label
                          data-testid="diff-comment-remove"
                          (click)="commentRemoved.emit(comment.id)"
                        >
                          ×
                        </button>
                      </div>
                    }
                  </div>
                }

                @if (commentable() && isComposing && anchor !== null) {
                  <div
                    class="border-border/60 bg-tray/80 flex flex-col gap-2 border-y px-3 py-2 font-sans text-xs whitespace-normal"
                    data-testid="diff-comment-composer"
                  >
                    <textarea
                      rows="2"
                      class="border-border bg-background text-foreground placeholder:text-muted-foreground focus-visible:ring-ring w-full resize-y rounded-md border px-2.5 py-1.5 font-sans text-xs focus-visible:ring-2 focus-visible:outline-none"
                      placeholder="Add review comment…"
                      i18n-placeholder
                      data-testid="diff-comment-input"
                      [value]="draftBody()"
                      (input)="onDraftInput($event)"
                      (keydown)="onDraftKeydown($event)"
                    ></textarea>
                    <div class="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        class="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring rounded-md px-2 py-1 text-xs transition-[color,background-color,transform] active:scale-[0.97] focus-visible:ring-2 focus-visible:outline-none"
                        data-testid="diff-comment-cancel"
                        (click)="cancelComposer()"
                        i18n
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        class="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring disabled:opacity-50 rounded-md px-2.5 py-1 text-xs font-medium transition-[background-color,transform] active:scale-[0.97] focus-visible:ring-2 focus-visible:outline-none"
                        data-testid="diff-comment-submit"
                        [disabled]="draftBody().trim().length === 0"
                        (click)="submitComposer()"
                        i18n
                      >
                        Add comment
                      </button>
                    </div>
                  </div>
                }
              }
            </div>
          }
        </div>
      }
      @if (truncated()) {
        <p class="text-muted-foreground border-border/60 border-t px-3 py-1.5 text-xs" i18n>
          This diff is long; only the start is shown.
        </p>
      }
    </div>
  `,
})
export class DiffPatch {
  readonly hunks = input.required<ReadonlyArray<DiffHunk>>();
  readonly truncated = input(false);
  readonly mode = input<'unified' | 'split'>('unified');
  readonly commentable = input(false);
  readonly comments = input<ReadonlyArray<DiffLineComment>>([]);
  readonly commentAdded = output<{ readonly anchor: DiffLineAnchor; readonly body: string }>();
  readonly commentRemoved = output<string>();

  protected readonly activeAnchor = signal<DiffLineAnchor | null>(null);
  protected readonly draftBody = signal('');

  private readonly commentsByAnchor = computed(() => {
    const map = new Map<string, Array<DiffLineComment>>();
    for (const comment of this.comments()) {
      const key = anchorKey(comment.side, comment.line);
      const existing = map.get(key);
      if (existing !== undefined) {
        existing.push(comment);
      } else {
        map.set(key, [comment]);
      }
    }
    return map;
  });

  protected splitRows(hunk: DiffHunk) {
    return toSplitRows(hunk.lines);
  }

  protected anchorForLine(line: DiffLine): DiffLineAnchor | null {
    if (line.kind === 'delete') {
      if (line.oldLine === undefined) return null;
      return { side: 'old', line: line.oldLine, kind: line.kind, text: line.text };
    }
    if (line.newLine !== undefined) {
      return { side: 'new', line: line.newLine, kind: line.kind, text: line.text };
    }
    if (line.oldLine !== undefined) {
      return { side: 'old', line: line.oldLine, kind: line.kind, text: line.text };
    }
    return null;
  }

  protected commentsFor(side: 'old' | 'new', line: number): ReadonlyArray<DiffLineComment> {
    return this.commentsByAnchor().get(anchorKey(side, line)) ?? [];
  }

  protected openComposer(anchor: DiffLineAnchor): void {
    const current = this.activeAnchor();
    if (current !== null && current.side === anchor.side && current.line === anchor.line) {
      this.cancelComposer();
      return;
    }
    this.activeAnchor.set(anchor);
    this.draftBody.set('');
  }

  protected cancelComposer(): void {
    this.activeAnchor.set(null);
    this.draftBody.set('');
  }

  protected onDraftInput(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLTextAreaElement) {
      this.draftBody.set(target.value);
    }
  }

  protected onDraftKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.cancelComposer();
      return;
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      this.submitComposer();
    }
  }

  protected submitComposer(): void {
    const anchor = this.activeAnchor();
    const body = this.draftBody().trim();
    if (anchor === null || body.length === 0) return;
    this.commentAdded.emit({ anchor, body });
    this.activeAnchor.set(null);
    this.draftBody.set('');
  }

  protected lineClass(line: DiffLine): string {
    if (line.kind === 'add') return 'bg-diff-add/10';
    if (line.kind === 'delete') return 'bg-diff-del/10';
    return '';
  }

  protected linePrefix(line: DiffLine): string {
    if (line.kind === 'add') return '+';
    if (line.kind === 'delete') return '−';
    return '';
  }
}
