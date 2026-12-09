import { describe, expect, it } from 'vitest';
import {
  addReviewComment,
  appendReviewToComposerText,
  commentsForFile,
  formatReviewCommentsForComposer,
  removeReviewComment,
  type InlineReviewComment,
} from './diff-review';

describe('diff-review', () => {
  it('adds, trims, filters by file, and removes comments', () => {
    let list: ReadonlyArray<InlineReviewComment> = [];
    list = addReviewComment(
      list,
      {
        path: 'src/a.ts',
        side: 'new',
        line: 10,
        lineKind: 'add',
        lineText: 'const x = 1;',
        body: '   ',
      },
      'c0',
    );
    expect(list).toHaveLength(0);

    list = addReviewComment(
      list,
      {
        path: 'src/a.ts',
        side: 'new',
        line: 10,
        lineKind: 'add',
        lineText: 'const x = 1;',
        body: '  Rename x to count  ',
      },
      'c1',
    );
    list = addReviewComment(
      list,
      {
        path: 'src/b.ts',
        side: 'old',
        line: 4,
        lineKind: 'delete',
        lineText: 'return null;',
        body: 'Keep null fallback',
      },
      'c2',
    );

    expect(list).toHaveLength(2);
    expect(commentsForFile(list, 'src/a.ts')).toEqual([
      { id: 'c1', side: 'new', line: 10, body: 'Rename x to count' },
    ]);

    const afterRemove = removeReviewComment(list, 'c1');
    expect(afterRemove.map((c) => c.id)).toEqual(['c2']);
  });

  it('formats multi-file review comments with side labels and line snippets', () => {
    const comments: ReadonlyArray<InlineReviewComment> = [
      {
        id: 'c1',
        path: 'src/a.ts',
        side: 'new',
        line: 42,
        lineKind: 'add',
        lineText: 'const x = 1;',
        body: 'Rename `x` to `count`.',
      },
      {
        id: 'c2',
        path: 'src/b.ts',
        side: 'old',
        line: 7,
        lineKind: 'delete',
        lineText: 'if (!ok) return;',
        body: 'Why was this guard removed?',
      },
    ];

    expect(formatReviewCommentsForComposer(comments)).toBe(
      [
        'Review comments:',
        '',
        '`src/a.ts` (line 42):',
        '> + const x = 1;',
        'Rename `x` to `count`.',
        '',
        '`src/b.ts` (old line 7):',
        '> - if (!ok) return;',
        'Why was this guard removed?',
      ].join('\n'),
    );
  });

  it('appends formatted review cleanly to empty or non-empty Composer text', () => {
    const review = 'Review comments:\n\n`src/a.ts` (line 1):\nFix this.';
    expect(appendReviewToComposerText('', review)).toBe(review);
    expect(appendReviewToComposerText('Please check this:', review)).toBe(
      `Please check this:\n\n${review}`,
    );
    expect(appendReviewToComposerText('Existing text', '')).toBe('Existing text');
  });
});
