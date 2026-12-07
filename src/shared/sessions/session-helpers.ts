import { Cause, Option, Predicate } from 'effect';
import type { SessionError } from './sessions.rpc';

/** Type guard for `SessionError` tagged errors. */
export const isSessionError = Predicate.isTagged('SessionError');

/** Extracts a `SessionError` from an Effect `Cause`, if present. */
export const findSessionError = (cause: Cause.Cause<unknown>): SessionError | null => {
  const err = Cause.findErrorOption(cause);
  if (Option.isSome(err) && isSessionError(err.value)) {
    return err.value as SessionError;
  }
  return null;
};

/** Formats a token count compactly (e.g. `500`, `20k`, `1.2M`). */
export const formatCompactTokens = (count: number): string => {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`;
  return String(count);
};
