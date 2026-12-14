import { Clock, Context, Effect, Layer, Schedule } from 'effect';
import { layerSessionsLive } from '../rpc/sessions';
import { Settings } from '../settings/settings';
import { layerSettingsMain } from '../settings/window';
import { layerSessionStoreLive, SessionStore } from './session-store';
import { Sessions } from './sessions';

export const WORKER_IDLE_MINUTE_MS = 60_000;
export const AUTO_CLOSE_WORKERS_INTERVAL = '5 minutes' as const;

export interface AutoCloseWorkersShape {
  /** Closes idle Workers older than `autoCloseIdleWorkerMinutes`, freeing resources and updating parent lists. */
  readonly sweep: Effect.Effect<void>;
}

/** Periodically closes idle Workers according to the `autoCloseIdleWorkerMinutes` execution Setting. */
export class AutoCloseWorkers extends Context.Service<AutoCloseWorkers, AutoCloseWorkersShape>()(
  'sessions/AutoCloseWorkers',
) {}

export const layerAutoCloseWorkers = Layer.effect(
  AutoCloseWorkers,
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const settings = yield* Settings;
    const store = yield* SessionStore;
    const sessions = yield* Sessions;

    const sweep = Effect.fn('AutoCloseWorkers.sweep')(function* () {
      const { autoCloseIdleWorkerMinutes } = yield* settings.get;
      if (autoCloseIdleWorkerMinutes === null || autoCloseIdleWorkerMinutes === undefined) return;
      const now = yield* Clock.currentTimeMillis;
      const cutoff = now - autoCloseIdleWorkerMinutes * WORKER_IDLE_MINUTE_MS;
      const all = yield* store.listAll;
      for (const meta of all) {
        if (meta.parentSessionId === undefined) continue;
        if (meta.archivedAt !== undefined) continue;
        if (meta.lastActivityAt > cutoff) continue;
        yield* sessions.closeIdleWorker(meta.id);
      }
    })();

    yield* sweep.pipe(
      Effect.repeat(Schedule.spaced(AUTO_CLOSE_WORKERS_INTERVAL)),
      Effect.forkIn(scope),
    );

    return AutoCloseWorkers.of({ sweep });
  }),
);

export const layerAutoCloseWorkersLive = layerAutoCloseWorkers.pipe(
  Layer.provide(Layer.mergeAll(layerSettingsMain, layerSessionStoreLive, layerSessionsLive)),
);
