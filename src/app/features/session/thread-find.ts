import type { MessageId } from '../../../shared/sessions/sessions.rpc';
import type { ThreadMessage } from './thread';

export interface ThreadFindMatch {
  readonly messageId: MessageId;
  readonly occurrence: number;
}

/**
 * Case-insensitive substring search across all rendered thread Messages in display order.
 * Returns one entry per match occurrence so next/prev navigation reflects true match counts.
 */
export const findThreadMatches = (
  messages: ReadonlyArray<ThreadMessage>,
  query: string,
): ReadonlyArray<ThreadFindMatch> => {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const matches: ThreadFindMatch[] = [];
  for (const message of messages) {
    const haystack = message.text.toLowerCase();
    let offset = 0;
    let occurrence = 0;
    while (offset <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, offset);
      if (idx < 0) break;
      matches.push({ messageId: message.id, occurrence });
      occurrence += 1;
      offset = idx + needle.length;
    }
  }
  return matches;
};
