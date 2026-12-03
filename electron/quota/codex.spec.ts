import { join } from 'node:path';
import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { Agents } from '../agents/agents';
import {
  CODEX_AGENT_ID,
  CODEX_USAGE_URL,
  CodexCredentialReader,
  CodexHttpError,
  CodexHttpTransport,
  makeCodexQuotaAdapter,
  parseCodexAuthJson,
  resolveCodexAuthPath,
  type CodexAuthState,
  type CodexHttpResponse,
  type CodexUsageRequest,
} from './codex';
import { QuotaAdapters } from './port';
import { layerQuotaService, QuotaService } from './quota-service';

const makeCodexDepsLayer = (opts: {
  readonly installed: boolean;
  readonly auth: CodexAuthState;
  readonly fetchUsage: (req: CodexUsageRequest) => Effect.Effect<CodexHttpResponse, CodexHttpError>;
}) =>
  Layer.mergeAll(
    Layer.succeed(Agents, {
      list: Effect.succeed(
        opts.installed
          ? [
              {
                id: CODEX_AGENT_ID,
                name: 'Codex',
                installKind: 'npm' as const,
                package: '@zed-industries/codex-acp',
                installed: true,
                imageLimits: { maxBase64Bytes: 1, maxDimensionPx: 1, maxPerMessage: 1 },
                capabilities: {
                  models: true,
                  effort: true,
                  images: true,
                  askMode: true,
                  resume: true,
                  contextUsage: true,
                  supportsCompaction: false,
                  supportsIsolatedSummary: false,
                  modelChangePreservesContext: false,
                  crossDeviceTools: true,
                },
                qualifiedVersion: '0.1.0',
              },
            ]
          : [],
      ),
      rescan: Effect.die('unused'),
      checkNativeVersion: () => Effect.die('unused'),
    }),
    Layer.succeed(CodexCredentialReader, {
      read: Effect.succeed(opts.auth),
    }),
    Layer.succeed(CodexHttpTransport, {
      fetchUsage: opts.fetchUsage,
    }),
  );

describe('CodexQuotaAdapter', () => {
  it.effect('returns notInstalled when Codex is not installed', () =>
    Effect.gen(function* () {
      const adapter = yield* makeCodexQuotaAdapter.pipe(
        Effect.provide(
          makeCodexDepsLayer({
            installed: false,
            auth: { _tag: 'missing' },
            fetchUsage: () =>
              Effect.fail(
                new CodexHttpError({ reason: 'NetworkError', detail: 'should not be called' }),
              ),
          }),
        ),
      );

      const res = yield* adapter.fetch;
      expect(adapter.agentId).toBe(CODEX_AGENT_ID);
      expect(res).toEqual({ _tag: 'notInstalled' });
    }),
  );

  it.effect('returns needsLogin when local credentials are missing', () =>
    Effect.gen(function* () {
      const adapter = yield* makeCodexQuotaAdapter.pipe(
        Effect.provide(
          makeCodexDepsLayer({
            installed: true,
            auth: { _tag: 'missing' },
            fetchUsage: () =>
              Effect.fail(
                new CodexHttpError({ reason: 'NetworkError', detail: 'should not be called' }),
              ),
          }),
        ),
      );

      const res = yield* adapter.fetch;
      expect(res._tag).toBe('needsLogin');
    }),
  );

  it.effect('returns noSubscriptionQuota for API-key-only setups', () =>
    Effect.gen(function* () {
      const adapter = yield* makeCodexQuotaAdapter.pipe(
        Effect.provide(
          makeCodexDepsLayer({
            installed: true,
            auth: { _tag: 'apiKey' },
            fetchUsage: () =>
              Effect.fail(
                new CodexHttpError({ reason: 'NetworkError', detail: 'should not be called' }),
              ),
          }),
        ),
      );

      const res = yield* adapter.fetch;
      expect(res._tag).toBe('noSubscriptionQuota');
    }),
  );

  it.effect(
    'fetches and normalizes primary/secondary windows, subscriptionLabel, and credits',
    () =>
      Effect.gen(function* () {
        const requests: Array<CodexUsageRequest> = [];
        const payload = {
          plan_type: 'plus',
          rate_limit: {
            allowed: true,
            limit_reached: false,
            primary_window: {
              used_percent: 32,
              limit_window_seconds: 18000,
              reset_at: 1764720000,
            },
            secondary_window: {
              used_percent: 65,
              limit_window_seconds: 604800,
              reset_at: 1765200000,
            },
          },
          code_review_rate_limit: {
            primary_window: {
              used_percent: 10,
              reset_after_seconds: 3600,
            },
          },
          credits: {
            has_credits: true,
            unlimited: false,
            balance: '14.25',
          },
        };

        const adapter = yield* makeCodexQuotaAdapter.pipe(
          Effect.provide(
            makeCodexDepsLayer({
              installed: true,
              auth: {
                _tag: 'oauth',
                accessToken: 'tok-secret',
                accountId: 'acct-123',
              },
              fetchUsage: (req) => {
                requests.push(req);
                return Effect.succeed({ status: 200, body: JSON.stringify(payload) });
              },
            }),
          ),
        );

        const res = yield* adapter.fetch;
        expect(requests).toEqual([
          {
            url: CODEX_USAGE_URL,
            accessToken: 'tok-secret',
            accountId: 'acct-123',
          },
        ]);

        expect(res._tag).toBe('ok');
        if (res._tag === 'ok') {
          expect(res.quota.agentId).toBe(CODEX_AGENT_ID);
          expect(res.quota.subscriptionLabel).toBe('Plus');
          expect(res.quota.windows).toHaveLength(3);
          expect(res.quota.windows[0]).toMatchObject({
            id: 'primary',
            label: '5-hour window',
            scope: { _tag: 'all' },
            usedPercent: 32,
            remainingPercent: 68,
            resetsAt: new Date(1764720000 * 1000).toISOString(),
          });
          expect(res.quota.windows[1]).toMatchObject({
            id: 'secondary',
            label: '7-day window',
            scope: { _tag: 'all' },
            usedPercent: 65,
            remainingPercent: 35,
            resetsAt: new Date(1765200000 * 1000).toISOString(),
          });
          expect(res.quota.windows[2]).toMatchObject({
            id: 'code-review',
            label: 'Code review',
            scope: { _tag: 'all' },
            usedPercent: 10,
            remainingPercent: 90,
          });
          expect(res.quota.windows[2]?.resetsAt).toBeDefined();
          expect(res.quota.extraUsage).toMatchObject({
            enabled: true,
            label: 'Credits (14.25 remaining)',
          });
        }
      }),
  );

  it.effect('maps 401 and 403 responses to needsLogin', () =>
    Effect.gen(function* () {
      for (const status of [401, 403]) {
        const adapter = yield* makeCodexQuotaAdapter.pipe(
          Effect.provide(
            makeCodexDepsLayer({
              installed: true,
              auth: { _tag: 'oauth', accessToken: 'tok' },
              fetchUsage: () => Effect.succeed({ status, body: 'Unauthorized' }),
            }),
          ),
        );
        const res = yield* adapter.fetch;
        expect(res._tag).toBe('needsLogin');
      }
    }),
  );

  it.effect(
    'maps 429 with Retry-After to rateLimited and preserves cached reading in QuotaService',
    () =>
      Effect.gen(function* () {
        let call = 0;
        const adapter = yield* makeCodexQuotaAdapter.pipe(
          Effect.provide(
            makeCodexDepsLayer({
              installed: true,
              auth: { _tag: 'oauth', accessToken: 'tok' },
              fetchUsage: () => {
                call += 1;
                if (call === 1) {
                  return Effect.succeed({
                    status: 200,
                    body: JSON.stringify({
                      plan_type: 'pro',
                      rate_limit: {
                        primary_window: { used_percent: 20, limit_window_seconds: 18000 },
                      },
                    }),
                  });
                }
                return Effect.succeed({
                  status: 429,
                  body: 'Too Many Requests',
                  retryAfterHeader: '120',
                });
              },
            }),
          ),
        );

        const layer = layerQuotaService.pipe(
          Layer.provide(Layer.succeed(QuotaAdapters, [adapter])),
        );

        const { first, second } = yield* Effect.gen(function* () {
          const quota = yield* QuotaService;
          const firstRes = yield* quota.forAgent(CODEX_AGENT_ID);
          const secondRes = yield* quota.forAgent(CODEX_AGENT_ID, { force: true });
          return { first: firstRes, second: secondRes };
        }).pipe(Effect.provide(layer));

        expect(first._tag).toBe('available');
        expect(second._tag).toBe('available');
        if (second._tag === 'available') {
          expect(second.quota.subscriptionLabel).toBe('Pro');
          expect(second.stale?.reason).toBe('rateLimited');
          expect(second.stale?.retryAfterMs).toBe(120_000);
        }
      }),
  );

  it.effect(
    'maps transport failures, 5xx responses, invalid JSON, and unreadable auth to transient',
    () =>
      Effect.gen(function* () {
        const transportErrAdapter = yield* makeCodexQuotaAdapter.pipe(
          Effect.provide(
            makeCodexDepsLayer({
              installed: true,
              auth: { _tag: 'oauth', accessToken: 'tok' },
              fetchUsage: () =>
                Effect.fail(new CodexHttpError({ reason: 'Timeout', detail: 'timed out' })),
            }),
          ),
        );
        expect((yield* transportErrAdapter.fetch)._tag).toBe('transient');

        const serverErrAdapter = yield* makeCodexQuotaAdapter.pipe(
          Effect.provide(
            makeCodexDepsLayer({
              installed: true,
              auth: { _tag: 'oauth', accessToken: 'tok' },
              fetchUsage: () => Effect.succeed({ status: 503, body: 'unavailable' }),
            }),
          ),
        );
        expect((yield* serverErrAdapter.fetch)._tag).toBe('transient');

        const badJsonAdapter = yield* makeCodexQuotaAdapter.pipe(
          Effect.provide(
            makeCodexDepsLayer({
              installed: true,
              auth: { _tag: 'oauth', accessToken: 'tok' },
              fetchUsage: () => Effect.succeed({ status: 200, body: '{not json' }),
            }),
          ),
        );
        expect((yield* badJsonAdapter.fetch)._tag).toBe('transient');

        const unreadableAuthAdapter = yield* makeCodexQuotaAdapter.pipe(
          Effect.provide(
            makeCodexDepsLayer({
              installed: true,
              auth: { _tag: 'unreadable', detail: 'corrupt auth.json' },
              fetchUsage: () =>
                Effect.fail(
                  new CodexHttpError({ reason: 'NetworkError', detail: 'should not be called' }),
                ),
            }),
          ),
        );
        expect((yield* unreadableAuthAdapter.fetch)._tag).toBe('transient');
      }),
  );
});

describe('parseCodexAuthJson & resolveCodexAuthPath', () => {
  it('parses ChatGPT OAuth tokens and optional account_id', () => {
    const auth = parseCodexAuthJson(
      JSON.stringify({
        auth_mode: 'chatgpt',
        tokens: {
          access_token: 'eyJ-access',
          account_id: 'acct-42',
        },
      }),
    );
    expect(auth).toEqual({
      _tag: 'oauth',
      accessToken: 'eyJ-access',
      accountId: 'acct-42',
    });
  });

  it('detects API-key-only setups from auth_mode, JSON OPENAI_API_KEY, or env', () => {
    expect(parseCodexAuthJson(JSON.stringify({ auth_mode: 'apikey' }))).toEqual({
      _tag: 'apiKey',
    });
    expect(parseCodexAuthJson(JSON.stringify({ OPENAI_API_KEY: 'sk-test' }))).toEqual({
      _tag: 'apiKey',
    });
    expect(parseCodexAuthJson(JSON.stringify({}), 'sk-env')).toEqual({
      _tag: 'apiKey',
    });
  });

  it('returns missing when empty and unreadable when invalid JSON', () => {
    expect(parseCodexAuthJson(JSON.stringify({}))).toEqual({ _tag: 'missing' });
    expect(parseCodexAuthJson('{bad')).toMatchObject({ _tag: 'unreadable' });
  });

  it('resolves $CODEX_HOME/auth.json or falls back to ~/.codex/auth.json', () => {
    expect(resolveCodexAuthPath({ CODEX_HOME: '/custom/codex' }, '/home/user')).toBe(
      join('/custom/codex', 'auth.json'),
    );
    expect(resolveCodexAuthPath({}, '/home/user')).toBe(join('/home/user', '.codex', 'auth.json'));
  });
});
