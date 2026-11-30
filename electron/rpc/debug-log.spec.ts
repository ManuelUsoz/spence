import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { logDiagnostic, makeDebugLog } from './debug-log';

describe('debug log', () => {
  it('keeps operation outcomes and drops free-form messages, causes and annotations', async () => {
    const log = makeDebugLog();
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* Effect.logInfo('private transcript');
        yield* Effect.succeed('private response').pipe(logDiagnostic('Agents.list'));
        yield* Effect.fail('secret token').pipe(logDiagnostic('Session.loginAgent'), Effect.ignore);
      }).pipe(Effect.annotateLogs('path', 'private path'), Effect.provide(log.layer)),
    );

    expect(
      log
        .snapshot()
        .map(({ timestamp, ...entry }) => [Number.isFinite(Date.parse(timestamp)), entry]),
    ).toEqual([
      [true, { operation: 'Agents.list', succeeded: true }],
      [true, { operation: 'Session.loginAgent', succeeded: false }],
    ]);
  });
});
