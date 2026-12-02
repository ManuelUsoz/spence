import { describe, expect, it } from '@effect/vitest';
import { Effect, Option } from 'effect';
import {
  ANTIGRAVITY_QUOTA_MIN_VERSION,
  AntigravityExecError,
  makeAntigravityQuotaAdapter,
  type AntigravityExecShape,
} from './antigravity';

const stubExec = (overrides: Partial<AntigravityExecShape> = {}): AntigravityExecShape => ({
  resolveBinary: Effect.succeed(Option.some('/usr/local/bin/agy')),
  checkVersion: () => Effect.succeed(Option.some('1.5.22')),
  runUsage: () => Effect.succeed(JSON.stringify({ plan: 'Pro', windows: [] })),
  ...overrides,
});

describe('AntigravityQuotaAdapter', () => {
  it.effect('returns notInstalled when agy binary is not found', () =>
    Effect.gen(function* () {
      const adapter = makeAntigravityQuotaAdapter(
        stubExec({ resolveBinary: Effect.succeed(Option.none()) }),
      );
      const res = yield* adapter.fetch;
      expect(res).toEqual({ _tag: 'notInstalled' });
    }),
  );

  it.effect('returns updateRequired when agy version is older than 1.5.22', () =>
    Effect.gen(function* () {
      const adapter = makeAntigravityQuotaAdapter(
        stubExec({ checkVersion: () => Effect.succeed(Option.some('1.5.21')) }),
      );
      const res = yield* adapter.fetch;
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

      const adapter = makeAntigravityQuotaAdapter(
        stubExec({ runUsage: () => Effect.succeed(JSON.stringify(payload)) }),
      );
      const res = yield* adapter.fetch;
      expect(res._tag).toBe('ok');
      if (res._tag === 'ok') {
        expect(res.quota.plan).toBe('Google AI Ultra');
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
      const authAdapter = makeAntigravityQuotaAdapter(
        stubExec({
          runUsage: () =>
            Effect.fail(
              new AntigravityExecError({
                reason: 'ExecFailed',
                detail: '401 Unauthenticated: please sign in',
              }),
            ),
        }),
      );
      const authRes = yield* authAdapter.fetch;
      expect(authRes._tag).toBe('needsLogin');

      const rateAdapter = makeAntigravityQuotaAdapter(
        stubExec({
          runUsage: () =>
            Effect.fail(
              new AntigravityExecError({
                reason: 'ExecFailed',
                detail: 'HTTP 429 Too Many Requests',
              }),
            ),
        }),
      );
      const rateRes = yield* rateAdapter.fetch;
      expect(rateRes._tag).toBe('rateLimited');
    }),
  );
});
