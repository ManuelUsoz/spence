/** Shared defensive JSON / HTTP parsing helpers for main-process Quota adapters. */

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const readNonEmptyString = (
  obj: Record<string, unknown>,
  ...keys: ReadonlyArray<string>
): string | undefined => {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
  }
  return undefined;
};

export const readFiniteNumber = (
  obj: Record<string, unknown>,
  ...keys: ReadonlyArray<string>
): number | undefined => {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return undefined;
};

export const clampPercent = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

export const parseRetryAfterMs = (
  header: string | undefined,
  nowMs: number,
): number | undefined => {
  if (header === undefined) return undefined;
  const trimmed = header.trim();
  if (trimmed === '') return undefined;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1000);
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - nowMs;
    return delta > 0 ? delta : undefined;
  }

  return undefined;
};
