import { describe, expect, it } from '@effect/vitest';
import { Deferred, Duration, Effect, Fiber, Layer, Ref } from 'effect';
import { TestClock } from 'effect/testing';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import type { AgentQuota } from '../../src/shared/quota/quota.rpc';
import { QuotaAdapters, type QuotaAdapter, type QuotaAdapterResult } from './port';
import {
  layerQuotaService,
  QUOTA_CACHE_TTL_MS,
  QUOTA_POST_TURN_COOLDOWN_MS,
  QuotaService,
} from './quota-service';

const ANTIGRAVITY = AgentId.make('antigravity');

const sampleQuota = (remainingPercent: number, fetchedAt = 1000): AgentQuota => ({
  agentId: ANTIGRAVITY,
  subscriptionLabel: 'Pro',
  windows: [
    {
      id: 'primary',
      label: '5-hour window',
      scope: { _tag: 'all' },
      usedPercent: 100 - remainingPercent,
      remainingPercent,
    },
  ],
  fetchedAt,
});

const makeLayer = (adapters: ReadonlyArray<QuotaAdapter>) =>
  layerQuotaService.pipe(Layer.provide(Layer.succeed(QuotaAdapters, adapters)));

describe('QuotaService', () => {
  it.effect('caches readings for the 3-minute TTL and refreshes after expiry', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const adapter: QuotaAdapter = {
        agentId: ANTIGRAVITY,
        fetch: Ref.updateAndGet(calls, (n) => n + 1).pipe(
          Effect.map((n) => ({ _tag: 'ok' as const, quota: sampleQuota(80 - n * 10) })),
        ),
      };

      const service = yield* QuotaService.use((s) => Effect.succeed(s)).pipe(
        Effect.provide(makeLayer([adapter])),
      );

      const first = yield* service.forAgent(ANTIGRAVITY);
      expect(first._tag).toBe('available');
      if (first._tag === 'available') {
        expect(first.quota.windows[0]?.remainingPercent).toBe(70);
      }

      // Within 3-minute TTL -> served from cache
      yield* TestClock.adjust(Duration.millis(QUOTA_CACHE_TTL_MS - 1000));
      const second = yield* service.forAgent(ANTIGRAVITY);
      expect(yield* Ref.get(calls)).toBe(1);
      if (second._tag === 'available') {
        expect(second.quota.windows[0]?.remainingPercent).toBe(70);
      }

      // After 3-minute TTL -> fetches fresh
      yield* TestClock.adjust(Duration.millis(2000));
      const third = yield* service.forAgent(ANTIGRAVITY);
      expect(yield* Ref.get(calls)).toBe(2);
      if (third._tag === 'available') {
        expect(third.quota.windows[0]?.remainingPercent).toBe(60);
      }
    }),
  );

  it.effect('honors the 60-second post-Turn cooldown before refreshing early', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const adapter: QuotaAdapter = {
        agentId: ANTIGRAVITY,
        fetch: Ref.updateAndGet(calls, (n) => n + 1).pipe(
          Effect.map((n) => ({ _tag: 'ok' as const, quota: sampleQuota(90 - n * 10) })),
        ),
      };

      const service = yield* QuotaService.use((s) => Effect.succeed(s)).pipe(
        Effect.provide(makeLayer([adapter])),
      );

      yield* service.forAgent(ANTIGRAVITY);
      expect(yield* Ref.get(calls)).toBe(1);

      // Turn ends 30s after fetch -> still inside 60s cooldown
      yield* TestClock.adjust(Duration.seconds(30));
      yield* service.notifyTurnEnded(ANTIGRAVITY);
      yield* service.forAgent(ANTIGRAVITY);
      expect(yield* Ref.get(calls)).toBe(1);

      // Advance past 60s cooldown (still under 3-min TTL) -> refreshes on next read
      yield* TestClock.adjust(Duration.millis(QUOTA_POST_TURN_COOLDOWN_MS));
      yield* service.forAgent(ANTIGRAVITY);
      expect(yield* Ref.get(calls)).toBe(2);
    }),
  );

  it.effect('deduplicates concurrent in-flight requests for the same Agent', () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const gate = yield* Deferred.make<void>();
      const adapter: QuotaAdapter = {
        agentId: ANTIGRAVITY,
        fetch: Effect.gen(function* () {
          yield* Ref.update(calls, (n) => n + 1);
          yield* Deferred.await(gate);
          return { _tag: 'ok' as const, quota: sampleQuota(67) };
        }),
      };

      const service = yield* QuotaService.use((s) => Effect.succeed(s)).pipe(
        Effect.provide(makeLayer([adapter])),
      );

      const f1 = yield* Effect.forkChild(service.forAgent(ANTIGRAVITY));
      const f2 = yield* Effect.forkChild(service.forAgent(ANTIGRAVITY));
      yield* Effect.yieldNow;
      yield* Deferred.succeed(gate, undefined);

      const [r1, r2] = yield* Effect.all([Fiber.join(f1), Fiber.join(f2)]);
      expect(yield* Ref.get(calls)).toBe(1);
      expect(r1._tag).toBe('available');
      expect(r2._tag).toBe('available');
    }),
  );

  it.effect('preserves last cached reading with stale metadata on 429 and backs off', () =>
    Effect.gen(function* () {
      const results = yield* Ref.make<ReadonlyArray<QuotaAdapterResult>>([
        { _tag: 'ok', quota: sampleQuota(67) },
        { _tag: 'rateLimited', detail: 'Too many requests', retryAfterMs: 120_000 },
        { _tag: 'ok', quota: sampleQuota(55) },
      ]);
      const calls = yield* Ref.make(0);
      const adapter: QuotaAdapter = {
        agentId: ANTIGRAVITY,
        fetch: Effect.gen(function* () {
          yield* Ref.update(calls, (n) => n + 1);
          return yield* Ref.modify(results, (list) => {
            const [head, ...rest] = list;
            return [head ?? { _tag: 'transient' as const, detail: 'empty' }, rest];
          });
        }),
      };

      const service = yield* QuotaService.use((s) => Effect.succeed(s)).pipe(
        Effect.provide(makeLayer([adapter])),
      );

      const first = yield* service.forAgent(ANTIGRAVITY);
      expect(first._tag).toBe('available');

      // Force refresh hits 429 -> preserves 67% reading with stale rateLimited info
      const limited = yield* service.forAgent(ANTIGRAVITY, { force: true });
      expect(limited._tag).toBe('available');
      if (limited._tag === 'available') {
        expect(limited.quota.windows[0]?.remainingPercent).toBe(67);
        expect(limited.stale?.reason).toBe('rateLimited');
        expect(limited.stale?.retryAfterMs).toBe(120_000);
      }

      // Non-forced read during backoff window does not call adapter again
      yield* TestClock.adjust(Duration.seconds(60));
      yield* service.forAgent(ANTIGRAVITY);
      expect(yield* Ref.get(calls)).toBe(2);

      // After backoff expires, next read succeeds and clears stale
      yield* TestClock.adjust(Duration.seconds(61));
      const recovered = yield* service.forAgent(ANTIGRAVITY);
      expect(yield* Ref.get(calls)).toBe(3);
      expect(recovered._tag).toBe('available');
      if (recovered._tag === 'available') {
        expect(recovered.quota.windows[0]?.remainingPercent).toBe(55);
        expect(recovered.stale).toBeUndefined();
      }
    }),
  );

  it.effect('transitions to needsLogin on 401 without preserving stale available data', () =>
    Effect.gen(function* () {
      const results = yield* Ref.make<ReadonlyArray<QuotaAdapterResult>>([
        { _tag: 'ok', quota: sampleQuota(67) },
        { _tag: 'needsLogin', detail: 'Session expired (401)' },
      ]);
      const adapter: QuotaAdapter = {
        agentId: ANTIGRAVITY,
        fetch: Ref.modify(results, (list) => {
          const [head, ...rest] = list;
          return [head ?? { _tag: 'transient' as const, detail: 'empty' }, rest];
        }),
      };

      const service = yield* QuotaService.use((s) => Effect.succeed(s)).pipe(
        Effect.provide(makeLayer([adapter])),
      );

      const first = yield* service.forAgent(ANTIGRAVITY);
      expect(first._tag).toBe('available');

      const after401 = yield* service.forAgent(ANTIGRAVITY, { force: true });
      expect(after401._tag).toBe('needsLogin');
    }),
  );
});
