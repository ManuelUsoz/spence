import { Clock, Context, Effect, Layer, Schedule } from 'effect';
import { layerSessionsLive } from '../rpc/sessions';
import { Settings } from '../settings/settings';
import { layerSettingsMain } from '../settings/window';
import { isNativeWorker, layerSessionStoreLive, SessionStore } from './session-store';
import { Sessions } from './sessions';

export const MINUTE_MS = 60_000;
export const AUTO_COMPACT_INTERVAL = '5 minutes' as const;

export interface AutoCompactShape {
  /** Compacts idle Sessions older than `autoCompactIdleMinutes`, skipping busy, archived, or already-compacted ones. */
  readonly sweep: Effect.Effect<void>;
}

/** Periodically compacts idle Sessions according to the `autoCompactIdleMinutes` execution Setting. */
export class AutoCompact extends Context.Service<AutoCompact, AutoCompactShape>()(
  'sessions/AutoCompact',
) {}

export const layerAutoCompact = Layer.effect(
  AutoCompact,
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const settings = yield* Settings;
    const store = yield* SessionStore;
    const sessions = yield* Sessions;

    const sweep = Effect.fn('AutoCompact.sweep')(function* () {
      const { autoCompactIdleMinutes } = yield* settings.get;
      if (autoCompactIdleMinutes === null || autoCompactIdleMinutes === undefined) return;
      const now = yield* Clock.currentTimeMillis;
      const cutoff = now - autoCompactIdleMinutes * MINUTE_MS;
      const all = yield* store.listAll;
      for (const meta of all) {
        if (meta.archivedAt !== undefined) continue;
        if (isNativeWorker(meta)) continue;
        if (meta.memoryLost === true) continue;
        if (meta.lastActivityAt > cutoff) continue;
        if (meta.contextUsage === undefined || meta.contextUsage.used <= 0) continue;
        if (meta.lastCompactedAt !== undefined && meta.lastCompactedAt >= meta.lastActivityAt) {
          continue;
        }
        const eligible = yield* sessions.isEligibleForAutoCompact(meta.id);
        if (!eligible) continue;
        yield* sessions
          .compact(meta.id)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning(`Auto-compact idle skipped ${meta.id}: ${error.detail}`),
            ),
          );
      }
    })();

    yield* sweep.pipe(Effect.repeat(Schedule.spaced(AUTO_COMPACT_INTERVAL)), Effect.forkIn(scope));

    return AutoCompact.of({ sweep });
  }),
);

export const layerAutoCompactLive = layerAutoCompact.pipe(
  Layer.provide(Layer.mergeAll(layerSettingsMain, layerSessionStoreLive, layerSessionsLive)),
);
