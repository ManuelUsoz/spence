import { describe, expect, it } from 'vitest';
import { MessageId, SessionId, TurnId } from '../../../shared/sessions/sessions.rpc';
import type { ThreadMessage } from './thread';
import { findThreadMatches } from './thread-find';

const turn1 = TurnId.make('turn-1');
const msg1 = MessageId.make('msg-1');
const msg2 = MessageId.make('msg-2');
const msg3 = MessageId.make('msg-3');

const msg = (id: MessageId, text: string, role: 'user' | 'agent' = 'agent'): ThreadMessage => ({
  id,
  turnId: turn1,
  role,
  text,
  images: [],
  pullRequests: [],
  issues: [],
  sessionContexts: [],
  gitContexts: [],
  terminalContexts: [],
  quotes: [],
  steer: false,
});

describe('thread-find', () => {
  it('returns empty matches for blank queries', () => {
    expect(findThreadMatches([msg(msg1, 'Hello world')], '   ')).toEqual([]);
  });

  it('finds case-insensitive occurrences across user and agent messages in order', () => {
    const messages = [
      msg(msg1, 'Check SessionView and session-list', 'user'),
      msg(msg2, 'Nothing relevant here', 'agent'),
      msg(msg3, 'In SessionView we bind sessionId', 'agent'),
    ];

    expect(findThreadMatches(messages, 'session')).toEqual([
      { messageId: msg1, occurrence: 0 },
      { messageId: msg1, occurrence: 1 },
      { messageId: msg3, occurrence: 0 },
      { messageId: msg3, occurrence: 1 },
    ]);
  });

  it('skips hidden routine local worker replies but keeps parent prompts and needsUser messages', () => {
    const parentId = SessionId.make('parent-1');
    const workerId = SessionId.make('worker-1');
    const messages: ReadonlyArray<ThreadMessage> = [
      {
        ...msg(msg1, 'Worker reply about session', 'user'),
        from: { sessionId: workerId, title: 'Worker', hops: 1 },
      },
      {
        ...msg(msg2, 'Parent prompt about session', 'user'),
        from: { sessionId: parentId, title: 'Parent', hops: 1 },
      },
      {
        ...msg(msg3, 'Worker asking about session', 'user'),
        from: { sessionId: workerId, title: 'Worker', needsUser: true },
      },
    ];

    expect(findThreadMatches(messages, 'session', parentId)).toEqual([
      { messageId: msg2, occurrence: 0 },
      { messageId: msg3, occurrence: 0 },
    ]);
  });
});
