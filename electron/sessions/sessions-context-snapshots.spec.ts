import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer, Stream } from 'effect';
import { ProjectId } from '../../src/shared/projects/projects.rpc';
import { TerminalId, TerminalsError } from '../../src/shared/terminals/terminals.rpc';
import { Terminals } from '../terminals/terminals';
import { Sessions } from './sessions';
import {
  events,
  text,
  TIMEOUT,
  transcript,
  untilTurnEnd,
  withSessionsCustom,
} from './sessions-spec-fakes';

describe('Sessions richer context snapshots', () => {
  it.effect(
    'resolves a referenced Session and Terminal buffer on prompt',
    () =>
      withSessionsCustom(
        {
          terminals: Layer.succeed(Terminals, {
            list: () => Effect.succeed([]),
            create: () => Effect.fail(new TerminalsError({ reason: 'NotFound', detail: 'unused' })),
            write: () => Effect.fail(new TerminalsError({ reason: 'NotFound', detail: 'unused' })),
            resize: () => Effect.fail(new TerminalsError({ reason: 'NotFound', detail: 'unused' })),
            kill: () => Effect.fail(new TerminalsError({ reason: 'NotFound', detail: 'unused' })),
            output: () => Stream.empty,
            getSnapshot: (id) =>
              Effect.succeed({
                info: {
                  id,
                  projectId: ProjectId.make('p-1'),
                  title: 'vitest',
                  cwd: '/repo',
                  running: true,
                  exitCode: null,
                },
                scrollback: '\u001B[31mFAIL\u001B[0m auth.spec.ts',
              }),
          }),
        },
        (projectId) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const refSessionId = yield* sessions.create(projectId);
            yield* sessions.prompt(refSessionId, text('echo:Update refresh token endpoint'));
            yield* untilTurnEnd(events(refSessionId));

            const targetId = yield* sessions.create(projectId);
            yield* sessions.prompt(
              targetId,
              text('echo:Follow up'),
              undefined,
              undefined,
              undefined,
              [
                {
                  _tag: 'session',
                  sessionId: refSessionId,
                  projectId,
                  projectName: 'demo',
                  title: 'Auth work',
                  crossProject: false,
                },
                {
                  _tag: 'terminal',
                  terminalId: TerminalId.make('term-1'),
                  title: 'vitest',
                },
              ],
            );

            const items = transcript(yield* untilTurnEnd(events(targetId)));
            const userMessage = items.find(
              (item) => item._tag === 'Message' && item.role === 'user',
            );
            expect(userMessage?._tag).toBe('Message');
            if (userMessage?._tag === 'Message') {
              const sessionPart = userMessage.parts.find((p) => p._tag === 'sessionContext');
              expect(sessionPart?._tag).toBe('sessionContext');
              if (sessionPart?._tag === 'sessionContext') {
                expect(sessionPart.sessionId).toBe(refSessionId);
                expect(sessionPart.snapshot).toContain('Update refresh token endpoint');
              }
              const terminalPart = userMessage.parts.find((p) => p._tag === 'terminalContext');
              expect(terminalPart?._tag).toBe('terminalContext');
              if (terminalPart?._tag === 'terminalContext') {
                expect(terminalPart.snapshot).toContain('FAIL auth.spec.ts');
                expect(terminalPart.snapshot).not.toContain('\u001B[');
              }
            }
          }),
      ),
    TIMEOUT,
  );
});
