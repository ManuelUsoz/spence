import type { TurnId, TurnOutcome } from '../../../shared/sessions/sessions.rpc';
import { changedFiles, type Thread, type ThreadMessage } from './thread';

export interface LastTurnRecovery {
  readonly turnId: TurnId;
  readonly message: ThreadMessage;
  readonly outcome: TurnOutcome;
  readonly canEditAndResend: boolean;
}

export interface ActiveFileMention {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

/**
 * Returns recovery info for the latest Turn when it failed, was interrupted/cancelled, or was cut short,
 * provided the user has not cleared/lost context after it. `canEditAndResend` is true when no file diffs
 * were recorded during that Turn.
 */
export const lastTurnRecovery = (thread: Thread): LastTurnRecovery | null => {
  if (thread.running !== null || thread.messages.length === 0) return null;
  if (thread.dividers.some((divider) => divider.beforeIndex >= thread.messages.length)) return null;
  const lastMessage = thread.messages.at(-1);
  if (lastMessage === undefined) return null;
  const lastTurnId = lastMessage.turnId;
  const outcome = thread.outcomes.get(lastTurnId);
  if (
    outcome === undefined ||
    (outcome._tag !== 'failed' && outcome._tag !== 'cancelled' && outcome._tag !== 'cutShort')
  ) {
    return null;
  }
  const message = thread.messages.find(
    (entry) => entry.turnId === lastTurnId && entry.role === 'user' && entry.from === undefined,
  );
  if (message === undefined) return null;
  const work = thread.work.get(lastTurnId);
  const hasFileChanges = work !== undefined && changedFiles(work).length > 0;
  return {
    turnId: lastTurnId,
    message,
    outcome,
    canEditAndResend: !hasFileChanges,
  };
};

/** Ordered user prompts sent in the Session, collapsing consecutive duplicates. */
export const userPromptHistory = (thread: Thread): ReadonlyArray<string> => {
  const out: string[] = [];
  for (const message of thread.messages) {
    if (message.role !== 'user' || message.from !== undefined) continue;
    if (message.text.trim() === '') continue;
    if (out.at(-1) === message.text) continue;
    out.push(message.text);
  }
  return out;
};

/**
 * Detects an active `#<query>` file mention at the caret when `#` appears at start of input or after whitespace
 * (avoiding collisions with `@#123` PR lookups).
 */
export const parseActiveFileMention = (text: string, caret: number): ActiveFileMention | null => {
  const clamped = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, clamped);
  const hashIndex = before.lastIndexOf('#');
  if (hashIndex < 0) return null;
  if (hashIndex > 0 && !/\s/.test(before[hashIndex - 1] ?? '')) return null;
  const query = before.slice(hashIndex + 1);
  if (/\s/.test(query)) return null;
  return { start: hashIndex, end: clamped, query };
};

/** Replaces the `#<query>` token with `filePath` plus a trailing space when needed. */
export const replaceFileMentionToken = (
  text: string,
  mention: ActiveFileMention,
  filePath: string,
): { readonly text: string; readonly caret: number } => {
  const before = text.slice(0, mention.start);
  const after = text.slice(mention.end);
  const trailingSpace = after.length > 0 && /^\s/.test(after) ? '' : ' ';
  const nextText = `${before}${filePath}${trailingSpace}${after}`;
  return {
    text: nextText,
    caret: before.length + filePath.length + trailingSpace.length,
  };
};
