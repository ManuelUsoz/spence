export const LARGE_PASTE_CHAR_THRESHOLD = 1_500;
export const LARGE_PASTE_LINE_THRESHOLD = 20;
export const MAX_COMPOSER_PASTES = 5;

export interface ComposerPaste {
  readonly id: string;
  readonly text: string;
  readonly lines: number;
  readonly chars: number;
}

const lineCount = (text: string): number => (text === '' ? 0 : text.split(/\r?\n/).length);

/** Returns true when a pasted or sent block is long enough to fold cleanly into a chip/collapsible block. */
export const isLargePaste = (text: string): boolean =>
  text.length >= LARGE_PASTE_CHAR_THRESHOLD || lineCount(text) >= LARGE_PASTE_LINE_THRESHOLD;

/** Wraps a large pasted text block with its line and character counts. */
export const makeComposerPaste = (text: string, id: string): ComposerPaste => ({
  id,
  text,
  lines: lineCount(text),
  chars: text.length,
});

/** Joins any folded paste blocks ahead of or alongside the Composer's text draft when sending. */
export const buildPromptTextWithPastes = (
  draft: string,
  pastes: ReadonlyArray<ComposerPaste>,
): string => {
  if (pastes.length === 0) return draft;
  const blocks = pastes.map((paste) => paste.text);
  const trimmed = draft.trim();
  if (trimmed === '') return blocks.join('\n\n');
  return `${draft}\n\n${blocks.join('\n\n')}`;
};
