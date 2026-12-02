import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import {
  CLAUDE_AGENT_ID,
  CLAUDE_OAUTH_BETA_HEADER,
  CLAUDE_USAGE_ENDPOINT,
  ClaudeHttpError,
  makeClaudeQuotaAdapter,
  parseClaudeCredentialsJson,
  type ClaudeCredentialsShape,
  type ClaudeHttpRequest,
  type ClaudeHttpShape,
} from './claude';

const stubCredentials = (
  overrides: Partial<ClaudeCredentialsShape> = {},
): ClaudeCredentialsShape => ({
  isInstalled: Effect.succeed(true),
  read: Effect.succeed({
    _tag: 'oauth',
    credentials: { accessToken: 'test-token', subscriptionType: 'pro' },
  }),
  ...overrides,
});

const stubHttp = (overrides: Partial<ClaudeHttpShape> = {}): ClaudeHttpShape => ({
  get: () => Effect.succeed({ status: 200, body: '{}' }),
  ...overrides,
});

describe('ClaudeQuotaAdapter', () => {
  it.effect('returns notInstalled when Claude is not installed', () =>
    Effect.gen(function* () {
      const adapter = makeClaudeQuotaAdapter(
        stubCredentials({ isInstalled: Effect.succeed(false) }),
        stubHttp(),
      );
      const res = yield* adapter.fetch;
      expect(res).toEqual({ _tag: 'notInstalled' });
    }),
  );

  it.effect('returns needsLogin when OAuth credentials are missing', () =>
    Effect.gen(function* () {
      const adapter = makeClaudeQuotaAdapter(
        stubCredentials({ read: Effect.succeed({ _tag: 'missing' }) }),
        stubHttp(),
      );
      const res = yield* adapter.fetch;
      expect(res._tag).toBe('needsLogin');
    }),
  );

  it.effect('returns noSubscriptionQuota when only ANTHROPIC_API_KEY is configured', () =>
    Effect.gen(function* () {
      const adapter = makeClaudeQuotaAdapter(
        stubCredentials({ read: Effect.succeed({ _tag: 'apiKeyOnly' }) }),
        stubHttp(),
      );
      const res = yield* adapter.fetch;
      expect(res._tag).toBe('noSubscriptionQuota');
    }),
  );

  it.effect(
    'sends OAuth bearer + anthropic-beta headers and normalizes windows, plan, and extra usage',
    () =>
      Effect.gen(function* () {
        let captured: ClaudeHttpRequest | undefined;
        const payload = {
          five_hour: {
            utilization: 23.4,
            resets_at: '2026-12-03T01:00:00Z',
          },
          seven_day: {
            utilization: 41.6,
            resets_at: '2026-12-08T00:00:00Z',
          },
          seven_day_sonnet: {
            utilization: 30,
            resets_at: '2026-12-08T00:00:00Z',
          },
          seven_day_opus: {
            utilization: 12,
            resets_at: '2026-12-08T00:00:00Z',
          },
          extra_usage: {
            is_enabled: true,
            used_credits: 1250,
            monthly_limit: 5000,
            currency: 'USD',
          },
        };

        const adapter = makeClaudeQuotaAdapter(
          stubCredentials({
            read: Effect.succeed({
              _tag: 'oauth',
              credentials: {
                accessToken: 'sk-ant-oat01-secret',
                subscriptionType: 'max',
                rateLimitTier: 'default_claude_max_20x',
              },
            }),
          }),
          stubHttp({
            get: (req) => {
              captured = req;
              return Effect.succeed({ status: 200, body: JSON.stringify(payload) });
            },
          }),
        );

        const res = yield* adapter.fetch;
        expect(captured).toEqual({
          url: CLAUDE_USAGE_ENDPOINT,
          headers: {
            Authorization: 'Bearer sk-ant-oat01-secret',
            'anthropic-beta': CLAUDE_OAUTH_BETA_HEADER,
            Accept: 'application/json',
          },
        });

        expect(res._tag).toBe('ok');
        if (res._tag === 'ok') {
          expect(res.quota.agentId).toBe(CLAUDE_AGENT_ID);
          expect(res.quota.plan).toBe('Max 20x');
          expect(res.quota.windows).toHaveLength(4);
          expect(res.quota.windows[0]).toEqual({
            id: 'five_hour',
            label: '5-hour window',
            scope: { _tag: 'all' },
            usedPercent: 23,
            remainingPercent: 77,
            resetsAt: '2026-12-03T01:00:00Z',
          });
          expect(res.quota.windows[1]).toEqual({
            id: 'seven_day',
            label: '7-day window',
            scope: { _tag: 'all' },
            usedPercent: 42,
            remainingPercent: 58,
            resetsAt: '2026-12-08T00:00:00Z',
          });
          expect(res.quota.windows[2]).toEqual({
            id: 'seven_day_sonnet',
            label: '7-day Sonnet',
            scope: { _tag: 'model', modelId: 'sonnet', modelLabel: 'Sonnet' },
            usedPercent: 30,
            remainingPercent: 70,
            resetsAt: '2026-12-08T00:00:00Z',
          });
          expect(res.quota.windows[3]).toEqual({
            id: 'seven_day_opus',
            label: '7-day Opus',
            scope: { _tag: 'model', modelId: 'opus', modelLabel: 'Opus' },
            usedPercent: 12,
            remainingPercent: 88,
            resetsAt: '2026-12-08T00:00:00Z',
          });
          expect(res.quota.extraUsage).toEqual({
            enabled: true,
            usedAmount: 12.5,
            limitAmount: 50,
            currency: 'USD',
          });
        }
      }),
  );

  it.effect('maps HTTP 401 to needsLogin', () =>
    Effect.gen(function* () {
      const adapter = makeClaudeQuotaAdapter(
        stubCredentials(),
        stubHttp({ get: () => Effect.succeed({ status: 401, body: '{"error":"unauthorized"}' }) }),
      );
      const res = yield* adapter.fetch;
      expect(res._tag).toBe('needsLogin');
    }),
  );

  it.effect('maps HTTP 429 to rateLimited and parses Retry-After seconds', () =>
    Effect.gen(function* () {
      const adapter = makeClaudeQuotaAdapter(
        stubCredentials(),
        stubHttp({
          get: () => Effect.succeed({ status: 429, body: '', retryAfter: '90' }),
        }),
      );
      const res = yield* adapter.fetch;
      expect(res._tag).toBe('rateLimited');
      if (res._tag === 'rateLimited') {
        expect(res.retryAfterMs).toBe(90_000);
      }
    }),
  );

  it.effect('maps HTTP 5xx, network errors, and invalid JSON to transient', () =>
    Effect.gen(function* () {
      const serverErrAdapter = makeClaudeQuotaAdapter(
        stubCredentials(),
        stubHttp({ get: () => Effect.succeed({ status: 503, body: 'unavailable' }) }),
      );
      expect((yield* serverErrAdapter.fetch)._tag).toBe('transient');

      const networkErrAdapter = makeClaudeQuotaAdapter(
        stubCredentials(),
        stubHttp({
          get: () =>
            Effect.fail(new ClaudeHttpError({ reason: 'NetworkError', detail: 'ECONNRESET' })),
        }),
      );
      expect((yield* networkErrAdapter.fetch)._tag).toBe('transient');

      const badJsonAdapter = makeClaudeQuotaAdapter(
        stubCredentials(),
        stubHttp({ get: () => Effect.succeed({ status: 200, body: 'not-json' }) }),
      );
      expect((yield* badJsonAdapter.fetch)._tag).toBe('transient');
    }),
  );

  it('parses claudeAiOauth credentials JSON and rejects missing tokens', () => {
    const parsed = parseClaudeCredentialsJson(
      JSON.stringify({
        claudeAiOauth: {
          accessToken: 'tok-123',
          subscriptionType: 'pro',
        },
      }),
    );
    expect(parsed).toEqual({
      accessToken: 'tok-123',
      subscriptionType: 'pro',
    });

    expect(parseClaudeCredentialsJson('{}')).toBeUndefined();
    expect(parseClaudeCredentialsJson('invalid')).toBeUndefined();
  });
});
