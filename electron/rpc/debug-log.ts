import { Effect, Exit, Logger } from 'effect';

type DiagnosticOperation =
  | 'Agents.list'
  | 'Agents.rescan'
  | 'Session.create'
  | 'Session.prompt'
  | 'Session.cancel'
  | 'Session.loginAgent'
  | 'Session.retryAgent';

class DiagnosticEvent {
  constructor(
    readonly operation: DiagnosticOperation,
    readonly succeeded: boolean,
  ) {}
}

export function logDiagnostic(operation: DiagnosticOperation) {
  return <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    effect.pipe(
      Effect.onExit((exit) => {
        const event = new DiagnosticEvent(operation, Exit.isSuccess(exit));
        return event.succeeded ? Effect.logInfo(event) : Effect.logWarning(event);
      }),
    );
}

export function makeDebugLog() {
  const entries: Array<{
    readonly timestamp: string;
    readonly operation: DiagnosticOperation;
    readonly succeeded: boolean;
  }> = [];
  const logger = Logger.make(({ message, date }) => {
    if (!Array.isArray(message)) return;
    const event: unknown = message[0];
    if (!(event instanceof DiagnosticEvent)) return;
    // Read only the typed event; arbitrary messages, annotations and causes may contain secrets.
    entries.push({
      timestamp: date.toISOString(),
      operation: event.operation,
      succeeded: event.succeeded,
    });
    if (entries.length > 200) entries.shift();
  });
  return {
    layer: Logger.layer([logger], { mergeWithExisting: true }),
    snapshot: () => [...entries],
  };
}

export const debugLog = makeDebugLog();
