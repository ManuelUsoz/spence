import { describe, expect, it } from 'vitest';
import { buildPromptTextWithPastes, makeComposerPaste } from './composer-pastes';

describe('composer-pastes', () => {
  it('builds prompt text from folded pastes with or without draft prose', () => {
    const paste1 = makeComposerPaste('line1\nline2', 'p1');
    const paste2 = makeComposerPaste('trace', 'p2');

    expect(buildPromptTextWithPastes('Explain this', [])).toBe('Explain this');
    expect(buildPromptTextWithPastes('   ', [paste1, paste2])).toBe('line1\nline2\n\ntrace');
    expect(buildPromptTextWithPastes('Explain:', [paste1])).toBe('Explain:\n\nline1\nline2');
  });
});
