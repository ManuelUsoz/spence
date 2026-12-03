const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const NAME_SUFFIXES = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v']);

/** Splits `text` into grapheme clusters so emoji/ZWJ sequences and surrogate pairs are never sliced in half. */
export const graphemes = (text: string): ReadonlyArray<string> =>
  Array.from(graphemeSegmenter.segment(text), (segment) => segment.segment);

/** Returns the first grapheme cluster of `text` (trimmed), or `fallback` when empty. */
export const firstGrapheme = (text: string, fallback = '?'): string => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return fallback;
  return graphemes(trimmed)[0] ?? fallback;
};

/**
 * Computes 1–2 character initials from a display name or handle, handling grapheme clusters
 * (emoji, accented letters, CJK) and skipping trailing generational suffixes (`Jr`, `Sr`, `II`, `III`, `IV`, `V`).
 */
export const initialsOf = (text: string, fallback = '?'): string => {
  const trimmed = text.trim();
  if (trimmed.length === 0) return fallback;
  const rawParts = trimmed.split(/[\s_-]+/).filter((part) => part.length > 0);
  const parts =
    rawParts.length > 1 && NAME_SUFFIXES.has((rawParts[rawParts.length - 1] ?? '').toLowerCase())
      ? rawParts.slice(0, -1)
      : rawParts;
  if (parts.length >= 2) {
    const first = graphemes(parts[0] ?? '')[0] ?? '';
    const last = graphemes(parts[parts.length - 1] ?? '')[0] ?? '';
    const combined = `${first}${last}`.toUpperCase();
    return combined.length > 0 ? combined : fallback;
  }
  const single = graphemes(parts[0] ?? trimmed)
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return single.length > 0 ? single : fallback;
};
