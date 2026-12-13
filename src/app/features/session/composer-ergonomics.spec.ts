import { describe, expect, it } from 'vitest';
import { MessageId, SessionId, StepId, TurnId } from '../../../shared/sessions/sessions.rpc';
import {
  lastTurnRecovery,
  parseActiveFileMention,
  replaceFileMentionToken,
  userPromptHistory,
} from './composer-ergonomics';
import { emptyThread, type Thread, type ThreadMessage, type TurnWork } from './thread';

const turn1 = TurnId.make('turn-1');
const turn2 = TurnId.make('turn-2');
const msg1 = MessageId.make('msg-1');
const msg2 = MessageId.make('msg-2');
const msg3 = MessageId.make('msg-3');

const userMessage = (
  id: MessageId,
  turnId: TurnId,
  text: string,
  extra: Partial<ThreadMessage> = {},
): ThreadMessage => ({
  id,
  turnId,
  role: 'user',
  text,
  images: [],
  pullRequests: [],
  issues: [],
  sessionContexts: [],
  gitContexts: [],
  terminalContexts: [],
  quotes: [],
  steer: false,
  ...extra,
});

const workWithDiff = (): TurnWork => ({
  startedAt: 100,
  endedAt: 200,
  lastActivityAt: 200,
  steps: [
    {
      _tag: 'Step',
      id: StepId.make('step-1'),
      turnId: turn1,
      kind: 'edit',
      title: 'Edit file',
      status: 'done',
      files: ['src/main.ts'],
      diffs: [{ path: 'src/main.ts', before: 'a', after: 'b' }],
      output: '',
    },
  ],
  thought: '',
  thoughtMs: 0,
  thinkingSince: null,
  activity: 'step',
  plan: null,
});

describe('composer-ergonomics', () => {
  describe('lastTurnRecovery', () => {
    it('returns recovery with canEditAndResend=true when the last Turn failed without file changes', () => {
      const thread: Thread = {
        ...emptyThread,
        messages: [userMessage(msg1, turn1, 'Fix bug')],
        outcomes: new Map([[turn1, { _tag: 'failed', reason: 'agentError', detail: 'boom' }]]),
      };

      expect(lastTurnRecovery(thread)).toEqual({
        turnId: turn1,
        message: thread.messages[0],
        outcome: { _tag: 'failed', reason: 'agentError', detail: 'boom' },
        canEditAndResend: true,
      });
    });

    it('sets canEditAndResend=false when the failed Turn already modified files', () => {
      const thread: Thread = {
        ...emptyThread,
        messages: [userMessage(msg1, turn1, 'Edit code')],
        outcomes: new Map([[turn1, { _tag: 'cancelled' }]]),
        work: new Map([[turn1, workWithDiff()]]),
      };

      const recovery = lastTurnRecovery(thread);
      expect(recovery).not.toBeNull();
      expect(recovery?.canEditAndResend).toBe(false);
    });

    it('returns null when the last Turn succeeded, is still running, or context was cleared after it', () => {
      expect(
        lastTurnRecovery({
          ...emptyThread,
          messages: [userMessage(msg1, turn1, 'Hi')],
          outcomes: new Map([[turn1, { _tag: 'done' }]]),
        }),
      ).toBeNull();

      expect(
        lastTurnRecovery({
          ...emptyThread,
          running: turn1,
          messages: [userMessage(msg1, turn1, 'Hi')],
          outcomes: new Map([[turn1, { _tag: 'failed', reason: 'agentError', detail: 'err' }]]),
        }),
      ).toBeNull();

      expect(
        lastTurnRecovery({
          ...emptyThread,
          messages: [userMessage(msg1, turn1, 'Hi')],
          outcomes: new Map([[turn1, { _tag: 'failed', reason: 'agentError', detail: 'err' }]]),
          dividers: [{ beforeIndex: 1, reason: 'cleared' }],
        }),
      ).toBeNull();
    });
  });

  describe('userPromptHistory', () => {
    it('collects non-empty local user prompts and collapses consecutive duplicates', () => {
      const thread: Thread = {
        ...emptyThread,
        messages: [
          userMessage(msg1, turn1, 'First prompt'),
          { ...userMessage(msg2, turn1, 'Agent reply'), role: 'agent' },
          userMessage(msg2, turn2, 'First prompt'),
          userMessage(msg3, turn2, 'Second prompt'),
          userMessage(MessageId.make('msg-4'), turn2, 'From peer', {
            from: { sessionId: SessionId.make('peer-session'), title: 'Peer', by: 'person' },
          }),
          userMessage(MessageId.make('msg-5'), turn2, '   '),
        ],
      };

      expect(userPromptHistory(thread)).toEqual(['First prompt', 'Second prompt']);
    });
  });

  describe('file mention helpers', () => {
    it('parses #query at start or after whitespace and ignores @#198 or mid-word #', () => {
      expect(parseActiveFileMention('#src', 4)).toEqual({ start: 0, end: 4, query: 'src' });
      expect(parseActiveFileMention('check #app.ts', 13)).toEqual({
        start: 6,
        end: 13,
        query: 'app.ts',
      });
      expect(parseActiveFileMention('Review @#198', 12)).toBeNull();
      expect(parseActiveFileMention('foo#bar', 7)).toBeNull();
      expect(parseActiveFileMention('#src done', 9)).toBeNull();
    });

    it('replaces #query with the chosen file path and trailing space cleanly', () => {
      const mention = parseActiveFileMention('Inspect #sess please', 13);
      if (mention === null) throw new Error('expected mention');
      expect(replaceFileMentionToken('Inspect #sess please', mention, 'src/session.ts')).toEqual({
        text: 'Inspect src/session.ts please',
        caret: 22,
      });

      const endMention = parseActiveFileMention('Open #main', 10);
      if (endMention === null) throw new Error('expected mention');
      expect(replaceFileMentionToken('Open #main', endMention, 'src/main.ts')).toEqual({
        text: 'Open src/main.ts ',
        caret: 17,
      });
    });
  });
});
