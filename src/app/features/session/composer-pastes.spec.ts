import { describe, expect, it } from 'vitest';
import {
  buildPromptTextWithPastes,
  isLargePaste,
  LARGE_PASTE_CHAR_THRESHOLD,
  LARGE_PASTE_LINE_THRESHOLD,
  makeComposerPaste,
} from './composer-pastes';

describe('composer-pastes', () => {
  it('detects large pastes by character length or line count', () => {
    expect(isLargePaste('short line')).toBe(false);
    expect(isLargePaste('a'.repeat(LARGE_PASTE_CHAR_THRESHOLD))).toBe(true);
    expect(
      isLargePaste(Array.from({ length: LARGE_PASTE_LINE_THRESHOLD }, () => 'x').join('\n')),
    ).toBe(true);
  });

  it('builds prompt text from folded pastes with or without draft prose', () => {
    const paste1 = makeComposerPaste('line1\nline2', 'p1');
    const paste2 = makeComposerPaste('trace', 'p2');

    expect(buildPromptTextWithPastes('Explain this', [])).toBe('Explain this');
    expect(buildPromptTextWithPastes('   ', [paste1, paste2])).toBe('line1\nline2\n\ntrace');
    expect(buildPromptTextWithPastes('Explain:', [paste1])).toBe('Explain:\n\nline1\nline2');
  });
});
