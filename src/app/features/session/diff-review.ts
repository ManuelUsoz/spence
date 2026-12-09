import type { DiffLineComment } from '@ui/diff';

/** A single inline review comment anchored to a specific file and diff line. */
export interface InlineReviewComment {
  readonly id: string;
  readonly path: string;
  readonly side: 'old' | 'new';
  readonly line: number;
  readonly lineKind: 'context' | 'add' | 'delete';
  readonly lineText: string;
  readonly body: string;
}

export type InlineReviewCommentDraft = Omit<InlineReviewComment, 'id'>;

let nextReviewCommentId = 1;

/** Adds a trimmed review comment to `list`, returning the unchanged list if `body` is blank. */
export const addReviewComment = (
  list: ReadonlyArray<InlineReviewComment>,
  draft: InlineReviewCommentDraft,
  id?: string,
): ReadonlyArray<InlineReviewComment> => {
  const body = draft.body.trim();
  if (body.length === 0) return list;
  const comment: InlineReviewComment = {
    ...draft,
    id: id ?? `review-${nextReviewCommentId++}`,
    body,
  };
  return [...list, comment];
};

/** Removes the review comment matching `id`. */
export const removeReviewComment = (
  list: ReadonlyArray<InlineReviewComment>,
  id: string,
): ReadonlyArray<InlineReviewComment> => list.filter((comment) => comment.id !== id);

/** Projects `list` into presentational `DiffLineComment` entries for `path`. */
export const commentsForFile = (
  list: ReadonlyArray<InlineReviewComment>,
  path: string,
): ReadonlyArray<DiffLineComment> =>
  list
    .filter((comment) => comment.path === path)
    .map((comment) => ({
      id: comment.id,
      side: comment.side,
      line: comment.line,
      body: comment.body,
    }));

const linePrefix = (kind: InlineReviewComment['lineKind']): string => {
  if (kind === 'add') return '+ ';
  if (kind === 'delete') return '- ';
  return '';
};

/** Formats anchored diff review comments into a structured follow-up prompt for the Composer. */
export const formatReviewCommentsForComposer = (
  comments: ReadonlyArray<InlineReviewComment>,
): string => {
  if (comments.length === 0) return '';
  const grouped = new Map<string, Array<InlineReviewComment>>();
  for (const comment of comments) {
    const existing = grouped.get(comment.path);
    if (existing !== undefined) {
      existing.push(comment);
    } else {
      grouped.set(comment.path, [comment]);
    }
  }

  const sections: string[] = [];
  for (const [filePath, fileComments] of grouped) {
    for (const comment of fileComments) {
      const location = comment.side === 'old' ? `old line ${comment.line}` : `line ${comment.line}`;
      const snippet = comment.lineText.trimEnd();
      const lines = [`\`${filePath}\` (${location}):`];
      if (snippet.length > 0) {
        lines.push(`> ${linePrefix(comment.lineKind)}${snippet}`);
      }
      lines.push(comment.body);
      sections.push(lines.join('\n'));
    }
  }

  return `Review comments:\n\n${sections.join('\n\n')}`;
};

/** Appends a formatted review block to existing Composer text without dropping user input. */
export const appendReviewToComposerText = (
  existingText: string,
  formattedReview: string,
): string => {
  const review = formattedReview.trim();
  if (review.length === 0) return existingText;
  const trimmedExisting = existingText.trimEnd();
  if (trimmedExisting.length === 0) return review;
  return `${trimmedExisting}\n\n${review}`;
};
