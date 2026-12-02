import { Clock, Context, Deferred, Effect, Layer, Ref } from 'effect';
import type { AgentId } from '../../src/shared/agents/agents.rpc';
import type { AgentQuotaStatus, QuotaSnapshot } from '../../src/shared/quota/quota.rpc';
import { QuotaAdapters, type QuotaAdapter, type QuotaAdapterResult } from './port';

/** Per-Agent cache time-to-live: 3 minutes. */
export const QUOTA_CACHE_TTL_MS = 3 * 60 * 1000;

/** Minimum time after a reading before a post-Turn refresh is allowed: 60 seconds. */
export const QUOTA_POST_TURN_COOLDOWN_MS = 60 * 1000;

/** Default backoff duration when a vendor returns 429 without a Retry-After hint. */
export const DEFAULT_RATE_LIMIT_BACKOFF_MS = 60 * 1000;

interface CacheEntry {
  readonly status: AgentQuotaStatus;
  readonly cachedAt: number;
  readonly backoffUntil?: number;
  readonly turnEndedAt?: number;
}

interface QuotaCacheState {
  readonly entries: ReadonlyMap<AgentId, CacheEntry>;
  readonly inFlight: ReadonlyMap<AgentId, Deferred.Deferred<AgentQuotaStatus>>;
}

export interface QuotaServiceShape {
  readonly snapshot: (options?: { readonly force?: boolean }) => Effect.Effect<QuotaSnapshot>;
  readonly forAgent: (
    agentId: AgentId,
    options?: { readonly force?: boolean },
  ) => Effect.Effect<AgentQuotaStatus>;
  readonly notifyTurnEnded: (agentId: AgentId) => Effect.Effect<void>;
}

export class QuotaService extends Context.Service<QuotaService, QuotaServiceShape>()(
  'quota/QuotaService',
) {}

const applyAdapterResult = (
  agentId: AgentId,
  result: QuotaAdapterResult,
  previous: CacheEntry | undefined,
  now: number,
): CacheEntry => {
  switch (result._tag) {
    case 'ok':
      return {
        status: { _tag: 'available', quota: result.quota },
        cachedAt: now,
      };
    case 'notInstalled':
      return {
        status: { _tag: 'notInstalled', agentId },
        cachedAt: now,
      };
    case 'needsLogin':
      return {
        status: {
          _tag: 'needsLogin',
          agentId,
          ...(result.detail !== undefined ? { detail: result.detail } : {}),
        },
        cachedAt: now,
      };
    case 'noSubscriptionQuota':
      return {
        status: {
          _tag: 'noSubscriptionQuota',
          agentId,
          ...(result.detail !== undefined ? { detail: result.detail } : {}),
        },
        cachedAt: now,
      };
    case 'updateRequired':
      return {
        status: {
          _tag: 'updateRequired',
          agentId,
          minimumVersion: result.minimumVersion,
          ...(result.installedVersion !== undefined
            ? { installedVersion: result.installedVersion }
            : {}),
        },
        cachedAt: now,
      };
    case 'rateLimited': {
      const backoffMs = result.retryAfterMs ?? DEFAULT_RATE_LIMIT_BACKOFF_MS;
      const backoffUntil = now + backoffMs;
      if (previous !== undefined && previous.status._tag === 'available') {
        return {
          status: {
            _tag: 'available',
            quota: previous.status.quota,
            stale: {
              reason: 'rateLimited',
              detail: result.detail,
              ...(result.retryAfterMs !== undefined ? { retryAfterMs: result.retryAfterMs } : {}),
              failedAt: now,
            },
          },
          cachedAt: previous.cachedAt,
          backoffUntil,
        };
      }
      return {
        status: {
          _tag: 'error',
          agentId,
          detail: result.detail,
          ...(result.retryAfterMs !== undefined ? { retryAfterMs: result.retryAfterMs } : {}),
        },
        cachedAt: now,
        backoffUntil,
      };
    }
    case 'transient': {
      if (previous !== undefined && previous.status._tag === 'available') {
        return {
          status: {
            _tag: 'available',
            quota: previous.status.quota,
            stale: {
              reason: 'transient',
              detail: result.detail,
              failedAt: now,
            },
          },
          cachedAt: previous.cachedAt,
        };
      }
      return {
        status: {
          _tag: 'error',
          agentId,
          detail: result.detail,
        },
        cachedAt: now,
      };
    }
  }
};

const isCacheFresh = (entry: CacheEntry, now: number, force: boolean): boolean => {
  if (force) return false;
  if (entry.backoffUntil !== undefined) {
    return now < entry.backoffUntil;
  }
  const age = now - entry.cachedAt;
  if (age >= QUOTA_CACHE_TTL_MS) return false;
  if (
    entry.turnEndedAt !== undefined &&
    entry.turnEndedAt > entry.cachedAt &&
    age >= QUOTA_POST_TURN_COOLDOWN_MS
  ) {
    return false;
  }
  return true;
};

export const layerQuotaService = Layer.effect(
  QuotaService,
  Effect.gen(function* () {
    const adapters = yield* QuotaAdapters;
    const adapterById = new Map<AgentId, QuotaAdapter>(adapters.map((a) => [a.agentId, a]));
    const stateRef = yield* Ref.make<QuotaCacheState>({
      entries: new Map(),
      inFlight: new Map(),
    });

    const forAgent = Effect.fnUntraced(function* (
      agentId: AgentId,
      options?: { readonly force?: boolean },
    ) {
      const adapter = adapterById.get(agentId);
      if (adapter === undefined) {
        return { _tag: 'notInstalled' as const, agentId };
      }

      const force = options?.force === true;
      const now = yield* Clock.currentTimeMillis;
      const current = yield* Ref.get(stateRef);

      const cached = current.entries.get(agentId);
      if (cached !== undefined && isCacheFresh(cached, now, force)) {
        return cached.status;
      }

      const existingFlight = current.inFlight.get(agentId);
      if (existingFlight !== undefined) {
        return yield* Deferred.await(existingFlight);
      }

      const deferred = yield* Deferred.make<AgentQuotaStatus>();
      type Claim =
        | { readonly _tag: 'join'; readonly deferred: Deferred.Deferred<AgentQuotaStatus> }
        | { readonly _tag: 'run'; readonly deferred: Deferred.Deferred<AgentQuotaStatus> };
      const claimed = yield* Ref.modify(stateRef, (s): readonly [Claim, QuotaCacheState] => {
        const already = s.inFlight.get(agentId);
        if (already !== undefined) {
          return [{ _tag: 'join', deferred: already }, s];
        }
        const nextInFlight = new Map(s.inFlight);
        nextInFlight.set(agentId, deferred);
        return [
          { _tag: 'run', deferred },
          { ...s, inFlight: nextInFlight },
        ];
      });

      if (claimed._tag === 'join') {
        return yield* Deferred.await(claimed.deferred);
      }

      return yield* Effect.ensuring(
        Effect.gen(function* () {
          const result = yield* adapter.fetch;
          const finishedAt = yield* Clock.currentTimeMillis;
          const nextStatus = yield* Ref.modify(stateRef, (s) => {
            const prev = s.entries.get(agentId);
            const nextEntry = applyAdapterResult(agentId, result, prev, finishedAt);
            const nextEntries = new Map(s.entries);
            nextEntries.set(agentId, nextEntry);
            const nextInFlight = new Map(s.inFlight);
            nextInFlight.delete(agentId);
            return [nextEntry.status, { entries: nextEntries, inFlight: nextInFlight }];
          });
          yield* Deferred.succeed(deferred, nextStatus);
          return nextStatus;
        }),
        Ref.update(stateRef, (s) => {
          if (s.inFlight.get(agentId) !== deferred) return s;
          const nextInFlight = new Map(s.inFlight);
          nextInFlight.delete(agentId);
          return { ...s, inFlight: nextInFlight };
        }),
      );
    });

    const snapshot = Effect.fnUntraced(function* (options?: { readonly force?: boolean }) {
      const agents = yield* Effect.forEach(
        adapters,
        (adapter) => forAgent(adapter.agentId, options),
        { concurrency: 'unbounded' },
      );
      const fetchedAt = yield* Clock.currentTimeMillis;
      return { agents, fetchedAt };
    });

    const notifyTurnEnded = Effect.fnUntraced(function* (agentId: AgentId) {
      const now = yield* Clock.currentTimeMillis;
      yield* Ref.update(stateRef, (s) => {
        const existing = s.entries.get(agentId);
        if (existing === undefined) return s;
        const nextEntries = new Map(s.entries);
        nextEntries.set(agentId, { ...existing, turnEndedAt: now });
        return { ...s, entries: nextEntries };
      });
    });

    return { snapshot, forAgent, notifyTurnEnded };
  }),
);
