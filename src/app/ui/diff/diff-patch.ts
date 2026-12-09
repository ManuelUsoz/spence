import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import { HlmTextareaImports } from '@ui/textarea';
import type {
  DiffCommentAnchor,
  DiffHunk,
  DiffLine,
  DiffLineSide,
  DiffPatchComment,
  DiffPatchCommentEdit,
  DiffPatchCommentSubmit,
} from './diff-model';
import { toSplitRows } from './diff-split';

interface ActiveSelection {
  readonly hunkIndex: number;
  readonly side: DiffLineSide;
  readonly startLine: number;
  readonly endLine: number;
}

const anchorKey = (side: DiffLineSide, line: number): string => `${side}:${line}`;

const lineAnchor = (line: DiffLine): { readonly side: DiffLineSide; readonly line: number } | null => {
  if (line.kind === 'delete') {
    return line.oldLine === undefined ? null : { side: 'old', line: line.oldLine };
  }
  const num = line.newLine ?? line.oldLine;
  return num === undefined ? null : { side: 'new', line: num };
};

@Component({
  selector: 'app-diff-patch',
  imports: [HlmButtonImports, HlmTextareaImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="border-border/60 bg-card overflow-hidden rounded-xl border">
      @if (commentable() && unanchoredComments().length > 0) {
        <div
          class="border-border/60 bg-muted/30 flex flex-col gap-1.5 border-b px-3 py-2"
          data-testid="diff-unanchored-comments"
        >
          <p class="text-muted-foreground text-[11px] font-medium" i18n>
            Other comments on this file
          </p>
          @for (comment of unanchoredComments(); track comment.id) {
            <div
              class="border-border/60 bg-background rounded-lg border px-2.5 py-2 text-xs"
              data-testid="diff-inline-comment"
              [attr.data-comment-id]="comment.id"
            >
              @if (editingId() === comment.id) {
                <div class="flex flex-col gap-2">
                  <textarea
                    hlmTextarea
                    class="min-h-14 rounded-lg px-2.5 py-1.5 font-sans text-xs"
                    rows="2"
                    [value]="editDraft()"
                    data-testid="diff-comment-edit-input"
                    (input)="editDraft.set($any($event.target).value)"
                    (keydown)="onEditKeydown($event, comment.id)"
                  ></textarea>
                  <div class="flex justify-end gap-1.5">
                    <button
                      hlmBtn
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="h-6 px-2 text-xs transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                      (click)="cancelEdit()"
                      i18n
                    >
                      Cancel
                    </button>
                    <button
                      hlmBtn
                      type="button"
                      size="sm"
                      class="h-6 px-2 text-xs transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                      [disabled]="editDraft().trim() === ''"
                      data-testid="diff-comment-edit-save"
                      (click)="commitEdit(comment.id)"
                      i18n
                    >
                      Save
                    </button>
                  </div>
                </div>
              } @else {
                <div class="flex items-start justify-between gap-2">
                  <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span class="text-muted-foreground font-mono text-[11px] tabular-nums">
                      {{ formatRange(comment.side, comment.startLine, comment.endLine) }}
                    </span>
                    <p class="text-foreground whitespace-pre-wrap wrap-anywhere font-sans text-xs">
                      {{ comment.body }}
                    </p>
                  </div>
                  <div class="flex shrink-0 items-center gap-0.5">
                    <button
                      hlmBtn
                      type="button"
                      variant="ghost"
                      size="sm"
                      class="text-muted-foreground hover:text-foreground h-6 px-1.5 text-[11px] transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                      data-testid="diff-comment-edit"
                      (click)="startEdit(comment)"
                      i18n
                    >
                      Edit
                    </button>
                    <button
                      hlmBtn
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      class="text-muted-foreground hover:text-foreground size-6 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                      aria-label="Remove comment"
                      i18n-aria-label
                      data-testid="diff-comment-remove"
                      (click)="removeComment.emit(comment.id)"
                    >
                      ×
                    </button>
                  </div>
                </div>
              }
            </div>
          }
        </div>
      }

      @for (hunk of hunks(); track $index; let hunkIdx = $index) {
        <div
          class="bg-tray text-muted-foreground border-border/60 border-b px-3 py-1 font-mono text-[11px]"
        >
          {{ hunk.header }}
        </div>
        <div class="@container overflow-x-auto py-1 font-mono text-xs leading-5">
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
                @let selected = commentable() && isLineSelected(hunkIdx, line);
                <div
                  class="group/diff-line flex whitespace-pre"
                  [class]="lineRowClass(line, selected)"
                  data-testid="diff-line"
                >
                  <span
                    class="text-muted-foreground w-10 shrink-0 pr-2.5 text-right tabular-nums select-none"
                    aria-hidden="true"
                    >{{ line.oldLine }}</span
                  >
                  <span
                    class="text-muted-foreground w-10 shrink-0 pr-2.5 text-right tabular-nums select-none"
                    aria-hidden="true"
                    >{{ line.newLine }}</span
                  >
                  @if (commentable()) {
                    @if (hasAnchor(line)) {
                      <button
                        type="button"
                        class="order-first text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring w-6 shrink-0 text-center opacity-0 transition-[opacity,color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none select-none group-hover/diff-line:opacity-100 focus-visible:opacity-100 focus-visible:ring-1 active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100 [@media(hover:none)]:opacity-60"
                        [class.opacity-100]="selected"
                        title="Comment on line (Shift+click for range)"
                        i18n-title
                        aria-label="Comment on line"
                        i18n-aria-label
                        data-testid="diff-comment-trigger"
                        (click)="onSelectLine(hunkIdx, line, $event)"
                      >
                        +
                      </button>
                    } @else {
                      <span class="order-first w-6 shrink-0 select-none" aria-hidden="true"></span>
                    }
                  }
                  <span class="w-3.5 shrink-0 select-none" aria-hidden="true">{{
                    linePrefix(line)
                  }}</span>
                  <span>{{ line.text }}</span>
                </div>

                @if (commentable()) {
                  @for (comment of commentsAfterLine(line); track comment.id) {
                    <div
                      class="border-border/60 bg-muted/35 sticky left-0 my-1 w-[100cqi] border-y px-3 py-2 font-sans whitespace-normal"
                      data-testid="diff-inline-comment"
                      [attr.data-comment-id]="comment.id"
                    >
                      @if (editingId() === comment.id) {
                        <div class="flex flex-col gap-2">
                          <textarea
                            hlmTextarea
                            class="min-h-14 rounded-lg px-2.5 py-1.5 font-sans text-xs"
                            rows="2"
                            [value]="editDraft()"
                            data-testid="diff-comment-edit-input"
                            (input)="editDraft.set($any($event.target).value)"
                            (keydown)="onEditKeydown($event, comment.id)"
                          ></textarea>
                          <div class="flex justify-end gap-1.5">
                            <button
                              hlmBtn
                              type="button"
                              variant="ghost"
                              size="sm"
                              class="h-6 px-2 text-xs transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                              (click)="cancelEdit()"
                              i18n
                            >
                              Cancel
                            </button>
                            <button
                              hlmBtn
                              type="button"
                              size="sm"
                              class="h-6 px-2 text-xs transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                              [disabled]="editDraft().trim() === ''"
                              data-testid="diff-comment-edit-save"
                              (click)="commitEdit(comment.id)"
                              i18n
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      } @else {
                        <div class="flex items-start justify-between gap-2">
                          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span class="text-muted-foreground font-mono text-[11px] tabular-nums">
                              {{ formatRange(comment.side, comment.startLine, comment.endLine) }}
                            </span>
                            <p
                              class="text-foreground whitespace-pre-wrap wrap-anywhere font-sans text-xs"
                            >
                              {{ comment.body }}
                            </p>
                          </div>
                          <div class="flex shrink-0 items-center gap-0.5">
                            <button
                              hlmBtn
                              type="button"
                              variant="ghost"
                              size="sm"
                              class="text-muted-foreground hover:text-foreground h-6 px-1.5 text-[11px] transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                              data-testid="diff-comment-edit"
                              (click)="startEdit(comment)"
                              i18n
                            >
                              Edit
                            </button>
                            <button
                              hlmBtn
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              class="text-muted-foreground hover:text-foreground size-6 transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                              aria-label="Remove comment"
                              i18n-aria-label
                              data-testid="diff-comment-remove"
                              (click)="removeComment.emit(comment.id)"
                            >
                              ×
                            </button>
                          </div>
                        </div>
                      }
                    </div>
                  }

                  @if (isSelectionEnd(hunkIdx, line)) {
                    @if (selection(); as sel) {
                      <div
                        class="border-border/70 bg-muted/40 sticky left-0 my-1 flex w-[100cqi] flex-col gap-2 border-y px-3 py-2.5 font-sans whitespace-normal"
                        data-testid="diff-inline-composer"
                      >
                        <div class="flex items-center justify-between gap-2 text-xs">
                          <span class="text-muted-foreground font-mono text-xs tabular-nums">
                            {{ formatRange(sel.side, sel.startLine, sel.endLine) }}
                          </span>
                          <span class="text-muted-foreground text-[11px]" i18n>
                            Shift+click another line for a range
                          </span>
                        </div>
                        <textarea
                          #commentInput
                          hlmTextarea
                          class="min-h-14 rounded-lg px-2.5 py-1.5 font-sans text-sm"
                          rows="2"
                          placeholder="Add a review comment…"
                          i18n-placeholder
                          [value]="draftBody()"
                          data-testid="diff-comment-input"
                          (input)="draftBody.set($any($event.target).value)"
                          (keydown)="onComposerKeydown($event)"
                        ></textarea>
                        <div class="flex items-center justify-end gap-1.5">
                          <button
                            hlmBtn
                            type="button"
                            variant="ghost"
                            size="sm"
                            class="h-7 px-2.5 text-xs transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                            data-testid="diff-comment-cancel"
                            (click)="cancelSelection()"
                            i18n
                          >
                            Cancel
                          </button>
                          <button
                            hlmBtn
                            type="button"
                            size="sm"
                            class="h-7 px-2.5 text-xs transition-[transform,color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                            [disabled]="draftBody().trim() === ''"
                            data-testid="diff-comment-submit"
                            (click)="submitSelection()"
                            i18n
                          >
                            Add comment
                          </button>
                        </div>
                      </div>
                    }
                  }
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
  readonly comments = input<ReadonlyArray<DiffPatchComment>>([]);

  readonly addComment = output<DiffPatchCommentSubmit>();
  readonly editComment = output<DiffPatchCommentEdit>();
  readonly removeComment = output<string>();

  protected readonly selection = signal<ActiveSelection | null>(null);
  protected readonly draftBody = signal('');
  protected readonly editingId = signal<string | null>(null);
  protected readonly editDraft = signal('');
  private readonly commentInput = viewChild<ElementRef<HTMLTextAreaElement>>('commentInput');

  private readonly anchoredKeys = computed(() => {
    const keys = new Set<string>();
    for (const hunk of this.hunks()) {
      for (const line of hunk.lines) {
        const anchor = lineAnchor(line);
        if (anchor !== null) keys.add(anchorKey(anchor.side, anchor.line));
      }
    }
    return keys;
  });

  private readonly commentsByEndLine = computed(() => {
    const map = new Map<string, Array<DiffPatchComment>>();
    for (const comment of this.comments()) {
      const key = anchorKey(comment.side, comment.endLine);
      const list = map.get(key);
      if (list === undefined) map.set(key, [comment]);
      else list.push(comment);
    }
    return map;
  });

  protected readonly unanchoredComments = computed(() => {
    const keys = this.anchoredKeys();
    return this.comments().filter((c) => !keys.has(anchorKey(c.side, c.endLine)));
  });

  constructor() {
    effect(() => {
      const inputEl = this.commentInput()?.nativeElement;
      if (inputEl !== undefined && this.selection() !== null) {
        inputEl.focus();
      }
    });
  }

  protected splitRows(hunk: DiffHunk) {
    return toSplitRows(hunk.lines);
  }

  protected hasAnchor(line: DiffLine): boolean {
    return lineAnchor(line) !== null;
  }

  protected lineClass(line: DiffLine): string {
    if (line.kind === 'add') return 'bg-diff-add/10';
    if (line.kind === 'delete') return 'bg-diff-del/10';
    return '';
  }

  protected lineRowClass(line: DiffLine, selected: boolean): string {
    if (selected) return 'bg-primary/10';
    return this.lineClass(line);
  }

  protected linePrefix(line: DiffLine): string {
    if (line.kind === 'add') return '+';
    if (line.kind === 'delete') return '−';
    return '';
  }

  protected formatRange(side: DiffLineSide, startLine: number, endLine: number): string {
    const range = startLine === endLine ? `L${startLine}` : `L${startLine}–L${endLine}`;
    return side === 'old' ? `${range} · removed` : range;
  }

  protected commentsAfterLine(line: DiffLine): ReadonlyArray<DiffPatchComment> {
    const anchor = lineAnchor(line);
    if (anchor === null) return [];
    return this.commentsByEndLine().get(anchorKey(anchor.side, anchor.line)) ?? [];
  }

  protected isLineSelected(hunkIndex: number, line: DiffLine): boolean {
    const sel = this.selection();
    if (sel === null || sel.hunkIndex !== hunkIndex) return false;
    const anchor = lineAnchor(line);
    if (anchor === null || anchor.side !== sel.side) return false;
    return anchor.line >= sel.startLine && anchor.line <= sel.endLine;
  }

  protected isSelectionEnd(hunkIndex: number, line: DiffLine): boolean {
    const sel = this.selection();
    if (sel === null || sel.hunkIndex !== hunkIndex) return false;
    const anchor = lineAnchor(line);
    return anchor !== null && anchor.side === sel.side && anchor.line === sel.endLine;
  }

  protected onSelectLine(hunkIndex: number, line: DiffLine, event: MouseEvent): void {
    const anchor = lineAnchor(line);
    if (anchor === null) return;
    const current = this.selection();
    if (event.shiftKey && current !== null && current.hunkIndex === hunkIndex && current.side === anchor.side) {
      this.selection.set({
        hunkIndex,
        side: anchor.side,
        startLine: Math.min(current.startLine, anchor.line),
        endLine: Math.max(current.endLine, anchor.line),
      });
      return;
    }
    this.selection.set({
      hunkIndex,
      side: anchor.side,
      startLine: anchor.line,
      endLine: anchor.line,
    });
    this.draftBody.set('');
  }

  protected cancelSelection(): void {
    this.selection.set(null);
    this.draftBody.set('');
  }

  protected submitSelection(): void {
    const sel = this.selection();
    const body = this.draftBody().trim();
    if (sel === null || body === '') return;
    const anchor: DiffCommentAnchor = {
      side: sel.side,
      startLine: sel.startLine,
      endLine: sel.endLine,
      snippet: this.extractSnippet(sel),
    };
    this.addComment.emit({ anchor, body });
    this.selection.set(null);
    this.draftBody.set('');
  }

  protected onComposerKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.cancelSelection();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      this.submitSelection();
    }
  }

  protected startEdit(comment: DiffPatchComment): void {
    this.editingId.set(comment.id);
    this.editDraft.set(comment.body);
  }

  protected cancelEdit(): void {
    this.editingId.set(null);
    this.editDraft.set('');
  }

  protected commitEdit(id: string): void {
    const body = this.editDraft().trim();
    if (body === '') return;
    this.editComment.emit({ id, body });
    this.editingId.set(null);
    this.editDraft.set('');
  }

  protected onEditKeydown(event: KeyboardEvent, id: string): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.cancelEdit();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      this.commitEdit(id);
    }
  }

  private extractSnippet(sel: ActiveSelection): string {
    const hunk = this.hunks()[sel.hunkIndex];
    if (hunk === undefined) return '';
    const texts: Array<string> = [];
    for (const line of hunk.lines) {
      const anchor = lineAnchor(line);
      if (anchor !== null && anchor.side === sel.side && anchor.line >= sel.startLine && anchor.line <= sel.endLine) {
        texts.push(line.text);
      }
    }
    return texts.join('\n');
  }
}
