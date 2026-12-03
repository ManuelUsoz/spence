import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer, Option } from 'effect';
import {
  ANTIGRAVITY_QUOTA_MIN_VERSION,
  AntigravityExec,
  AntigravityExecError,
  makeAntigravityQuotaAdapter,
  type AntigravityExecShape,
} from './antigravity';

const stubExecLayer = (overrides: Partial<AntigravityExecShape> = {}) =>
  Layer.succeed(AntigravityExec, {
    resolveBinary: Effect.succeed(Option.some('/usr/local/bin/agy')),
    checkVersion: () => Effect.succeed(Option.some('1.5.22')),
    runUsage: () => Effect.succeed(JSON.stringify({ plan: 'Pro', windows: [] })),
    ...overrides,
  });

const fetchWith = (overrides: Partial<AntigravityExecShape> = {}) =>
  makeAntigravityQuotaAdapter.pipe(
    Effect.flatMap((adapter) => adapter.fetch),
    Effect.provide(stubExecLayer(overrides)),
  );

describe('AntigravityQuotaAdapter', () => {
  it.effect('returns notInstalled when agy binary is not found', () =>
    Effect.gen(function* () {
      const res = yield* fetchWith({ resolveBinary: Effect.succeed(Option.none()) });
      expect(res).toEqual({ _tag: 'notInstalled' });
    }),
  );

  it.effect('returns updateRequired when agy version is older than 1.5.22', () =>
    Effect.gen(function* () {
      const res = yield* fetchWith({ checkVersion: () => Effect.succeed(Option.some('1.5.21')) });
      expect(res).toEqual({
        _tag: 'updateRequired',
        minimumVersion: ANTIGRAVITY_QUOTA_MIN_VERSION,
        installedVersion: '1.5.21',
      });
    }),
  );

  it.effect('normalizes agy usage --json payload into AgentQuota', () =>
    Effect.gen(function* () {
      const payload = {
        plan: 'Google AI Ultra',
        windows: [
          {
            id: '5h',
            label: '5-hour window',
            remainingPercent: 67,
            resetsAt: '2026-12-03T01:00:00Z',
          },
          {
            id: 'gemini-pro',
            label: 'Gemini 2.5 Pro',
            modelId: 'gemini-2.5-pro',
            usedPercent: 80,
          },
        ],
        extraUsage: {
          enabled: true,
          usedAmount: 4.5,
          limitAmount: 20,
          currency: 'USD',
        },
      };

      const res = yield* fetchWith({ runUsage: () => Effect.succeed(JSON.stringify(payload)) });
      expect(res._tag).toBe('ok');
      if (res._tag === 'ok') {
        expect(res.quota.subscriptionLabel).toBe('Google AI Ultra');
        expect(res.quota.windows).toHaveLength(2);
        expect(res.quota.windows[0]).toMatchObject({
          id: '5h',
          label: '5-hour window',
          scope: { _tag: 'all' },
          remainingPercent: 67,
          usedPercent: 33,
          resetsAt: '2026-12-03T01:00:00Z',
        });
        expect(res.quota.windows[1]).toMatchObject({
          id: 'gemini-pro',
          scope: { _tag: 'model', modelId: 'gemini-2.5-pro' },
          usedPercent: 80,
          remainingPercent: 20,
        });
        expect(res.quota.extraUsage).toMatchObject({
          enabled: true,
          usedAmount: 4.5,
          limitAmount: 20,
          currency: 'USD',
        });
      }
    }),
  );

  it.effect('maps auth errors to needsLogin and 429 to rateLimited', () =>
    Effect.gen(function* () {
      const authRes = yield* fetchWith({
        runUsage: () =>
          Effect.fail(
            new AntigravityExecError({
              reason: 'ExecFailed',
              detail: '401 Unauthenticated: please sign in',
            }),
          ),
      });
      expect(authRes._tag).toBe('needsLogin');

      const rateRes = yield* fetchWith({
        runUsage: () =>
          Effect.fail(
            new AntigravityExecError({
              reason: 'ExecFailed',
              detail: 'HTTP 429 Too Many Requests',
            }),
          ),
      });
      expect(rateRes._tag).toBe('rateLimited');
    }),
  );
});
