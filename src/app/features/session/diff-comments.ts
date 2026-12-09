import {
  MAX_COMPOSER_DIFF_COMMENTS,
  type ComposerDiffComment,
  type DiffCommentSide,
  type TurnId,
} from '../../../shared/sessions/sessions.rpc';

export type AddDiffCommentStatus = 'added' | 'limit' | 'empty';

/** Compact line range label (`L12` or `L12–L15`). */
export const formatDiffLineBadge = (startLine: number, endLine: number): string =>
  startLine === endLine ? `L${startLine}` : `L${startLine}–L${endLine}`;

/** Full line location label (`L12`, `L12–L15`, or `L12, removed`). */
export const formatDiffLineLocation = (
  side: DiffCommentSide,
  startLine: number,
  endLine: number,
): string => {
  const range = formatDiffLineBadge(startLine, endLine);
  return side === 'old' ? `${range}, removed` : range;
};

/** Appends a trimmed diff comment, enforcing `MAX_COMPOSER_DIFF_COMMENTS`. */
export const addDiffComment = (
  list: ReadonlyArray<ComposerDiffComment>,
  comment: ComposerDiffComment,
): {
  readonly comments: ReadonlyArray<ComposerDiffComment>;
  readonly status: AddDiffCommentStatus;
} => {
  const body = comment.body.trim();
  if (body === '') {
    return { comments: list, status: 'empty' };
  }
  if (list.length >= MAX_COMPOSER_DIFF_COMMENTS) {
    return { comments: list, status: 'limit' };
  }
  const normalized: ComposerDiffComment = {
    ...comment,
    body,
    startLine: Math.min(comment.startLine, comment.endLine),
    endLine: Math.max(comment.startLine, comment.endLine),
  };
  return { comments: [...list, normalized], status: 'added' };
};

/** Updates an existing diff comment's body if the trimmed text is non-empty. */
export const updateDiffComment = (
  list: ReadonlyArray<ComposerDiffComment>,
  id: string,
  body: string,
): ReadonlyArray<ComposerDiffComment> => {
  const trimmed = body.trim();
  if (trimmed === '') return list;
  return list.map((comment) => (comment.id === id ? { ...comment, body: trimmed } : comment));
};

/** Removes the diff comment matching `id`. */
export const removeDiffComment = (
  list: ReadonlyArray<ComposerDiffComment>,
  id: string,
): ReadonlyArray<ComposerDiffComment> => list.filter((comment) => comment.id !== id);

/**
 * Returns pending comments for `path`. When `turnId` is provided (per-Turn view), includes
 * comments anchored on that Turn or on the Session total diff; when omitted (Session total view),
 * includes all comments for `path`.
 */
export const commentsForFile = (
  list: ReadonlyArray<ComposerDiffComment>,
  path: string,
  turnId?: TurnId,
): ReadonlyArray<ComposerDiffComment> =>
  list.filter(
    (comment) =>
      comment.path === path &&
      (turnId === undefined || comment.turnId === undefined || comment.turnId === turnId),
  );

/** Formats pending inline diff comments as a structured Markdown review block. */
export const formatDiffCommentsMessage = (comments: ReadonlyArray<ComposerDiffComment>): string => {
  if (comments.length === 0) return '';

  const pathOrder = new Map<string, number>();
  for (const comment of comments) {
    if (!pathOrder.has(comment.path)) {
      pathOrder.set(comment.path, pathOrder.size);
    }
  }

  const sorted = [...comments].sort((a, b) => {
    const pathDiff = (pathOrder.get(a.path) ?? 0) - (pathOrder.get(b.path) ?? 0);
    if (pathDiff !== 0) return pathDiff;
    if (a.startLine !== b.startLine) return a.startLine - b.startLine;
    return a.endLine - b.endLine;
  });

  const sections: Array<string> = ['Diff review comments:'];
  for (const comment of sorted) {
    const location = formatDiffLineLocation(comment.side, comment.startLine, comment.endLine);
    const lines: Array<string> = [`### \`${comment.path}\` (${location})`];
    const snippet = comment.snippet.trimEnd();
    if (snippet !== '') {
      const fence = snippet.includes('```') ? '~~~~' : '```';
      lines.push(fence, snippet, fence);
    }
    lines.push(comment.body);
    sections.push(lines.join('\n'));
  }

  return sections.join('\n\n');
};

/** Combines Composer text with formatted inline diff comments, if any. */
export const buildPromptTextWithDiffComments = (
  text: string,
  comments: ReadonlyArray<ComposerDiffComment>,
): string => {
  const formatted = formatDiffCommentsMessage(comments);
  if (formatted === '') return text;
  if (text.trim() === '') return formatted;
  return `${text}\n\n${formatted}`;
};
