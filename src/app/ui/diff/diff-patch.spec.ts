import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { DiffPatch } from './diff-patch';
import type { DiffHunk, DiffLineAnchor, DiffLineComment } from './diff-model';

const SAMPLE_HUNKS: ReadonlyArray<DiffHunk> = [
  {
    header: '@@ -1,2 +1,2 @@',
    lines: [
      { kind: 'delete', oldLine: 1, text: 'const x = 1;' },
      { kind: 'add', newLine: 1, text: 'const count = 1;' },
      { kind: 'context', oldLine: 2, newLine: 2, text: 'export { count };' },
    ],
  },
];

describe('DiffPatch inline comments', () => {
  it('hides comment triggers when commentable is false', () => {
    const fixture = TestBed.createComponent(DiffPatch);
    fixture.componentRef.setInput('hunks', SAMPLE_HUNKS);
    fixture.detectChanges();

    const triggers = fixture.nativeElement.querySelectorAll(
      '[data-testid="diff-line-comment-trigger"]',
    );
    expect(triggers.length).toBe(0);
  });

  it('opens an inline composer, emits commentAdded, and supports cancelling', () => {
    const fixture = TestBed.createComponent(DiffPatch);
    fixture.componentRef.setInput('hunks', SAMPLE_HUNKS);
    fixture.componentRef.setInput('commentable', true);
    fixture.detectChanges();

    const added: Array<{ readonly anchor: DiffLineAnchor; readonly body: string }> = [];
    fixture.componentInstance.commentAdded.subscribe((event) => added.push(event));

    const triggers = fixture.nativeElement.querySelectorAll(
      '[data-testid="diff-line-comment-trigger"]',
    ) as NodeListOf<HTMLButtonElement>;
    expect(triggers.length).toBe(3);

    // Click the added line (index 1 -> new line 1)
    triggers[1]?.click();
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector(
      '[data-testid="diff-comment-input"]',
    ) as HTMLTextAreaElement | null;
    expect(textarea).not.toBeNull();
    if (textarea !== null) {
      textarea.value = 'Nice rename';
      textarea.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();

    const submit = fixture.nativeElement.querySelector(
      '[data-testid="diff-comment-submit"]',
    ) as HTMLButtonElement | null;
    submit?.click();
    fixture.detectChanges();

    expect(added).toEqual([
      {
        anchor: { side: 'new', line: 1, kind: 'add', text: 'const count = 1;' },
        body: 'Nice rename',
      },
    ]);
    expect(fixture.nativeElement.querySelector('[data-testid="diff-comment-composer"]')).toBeNull();
  });

  it('renders existing comments and emits commentRemoved on click', () => {
    const fixture = TestBed.createComponent(DiffPatch);
    const existing: ReadonlyArray<DiffLineComment> = [
      { id: 'c1', side: 'old', line: 1, body: 'Keep old name?' },
    ];
    fixture.componentRef.setInput('hunks', SAMPLE_HUNKS);
    fixture.componentRef.setInput('commentable', true);
    fixture.componentRef.setInput('comments', existing);
    fixture.detectChanges();

    const removed: string[] = [];
    fixture.componentInstance.commentRemoved.subscribe((id) => removed.push(id));

    const rendered = fixture.nativeElement.querySelectorAll('[data-testid="diff-line-comment"]');
    expect(rendered.length).toBe(1);
    expect(rendered[0]?.textContent).toContain('Keep old name?');

    const removeBtn = fixture.nativeElement.querySelector(
      '[data-testid="diff-comment-remove"]',
    ) as HTMLButtonElement | null;
    removeBtn?.click();
    expect(removed).toEqual(['c1']);
  });
});
