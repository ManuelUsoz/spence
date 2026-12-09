import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type {
  DiffHunk,
  DiffPatchComment,
  DiffPatchCommentEdit,
  DiffPatchCommentSubmit,
} from './diff-model';
import { DiffPatch } from './diff-patch';

@Component({
  imports: [DiffPatch],
  template: `
    <app-diff-patch
      [hunks]="hunks()"
      [commentable]="commentable()"
      [comments]="comments()"
      (addComment)="submitted.push($event)"
      (editComment)="edited.push($event)"
      (removeComment)="removed.push($event)"
    />
  `,
})
class Host {
  readonly hunks = signal<ReadonlyArray<DiffHunk>>([
    {
      header: '@@ -1,2 +1,3 @@',
      lines: [
        { kind: 'context', oldLine: 1, newLine: 1, text: 'const a = 1;' },
        { kind: 'delete', oldLine: 2, text: 'const b = 2;' },
        { kind: 'add', newLine: 2, text: 'const b = 3;' },
        { kind: 'add', newLine: 3, text: 'const c = 4;' },
      ],
    },
  ]);
  readonly commentable = signal(true);
  readonly comments = signal<ReadonlyArray<DiffPatchComment>>([]);
  readonly submitted: Array<DiffPatchCommentSubmit> = [];
  readonly edited: Array<DiffPatchCommentEdit> = [];
  readonly removed: Array<string> = [];
}

describe('DiffPatch inline comments', () => {
  it('submits single-line and Shift+click range comments', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const triggers = Array.from(
      el.querySelectorAll<HTMLButtonElement>('[data-testid="diff-comment-trigger"]'),
    );
    expect(triggers).toHaveLength(4);

    // Click line 2 (new) then Shift+click line 3 (new)
    triggers[2]?.click();
    fixture.detectChanges();
    triggers[3]?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    fixture.detectChanges();

    const input = el.querySelector<HTMLTextAreaElement>('[data-testid="diff-comment-input"]');
    expect(input).not.toBeNull();
    if (input !== null) {
      input.value = 'Extract these constants';
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();

    const submitBtn = el.querySelector<HTMLButtonElement>('[data-testid="diff-comment-submit"]');
    submitBtn?.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.submitted).toEqual([
      {
        anchor: {
          side: 'new',
          startLine: 2,
          endLine: 3,
          snippet: 'const b = 3;\nconst c = 4;',
        },
        body: 'Extract these constants',
      },
    ]);
  });

  it('renders anchored and unanchored comments with inline edit and remove', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.comments.set([
      { id: 'c-1', side: 'new', startLine: 2, endLine: 2, body: 'Initial note' },
      { id: 'c-2', side: 'new', startLine: 99, endLine: 99, body: 'Shifted line note' },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-testid="diff-unanchored-comments"]')?.textContent).toContain(
      'Shifted line note',
    );

    const commentCard = el.querySelector('[data-comment-id="c-1"]') as HTMLElement;
    expect(commentCard.textContent).toContain('Initial note');

    commentCard.querySelector<HTMLButtonElement>('[data-testid="diff-comment-edit"]')?.click();
    fixture.detectChanges();

    const editInput = commentCard.querySelector<HTMLTextAreaElement>(
      '[data-testid="diff-comment-edit-input"]',
    );
    if (editInput !== null) {
      editInput.value = 'Revised note';
      editInput.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();

    commentCard.querySelector<HTMLButtonElement>('[data-testid="diff-comment-edit-save"]')?.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.edited).toEqual([{ id: 'c-1', body: 'Revised note' }]);

    commentCard.querySelector<HTMLButtonElement>('[data-testid="diff-comment-remove"]')?.click();
    expect(fixture.componentInstance.removed).toEqual(['c-1']);
  });
});
