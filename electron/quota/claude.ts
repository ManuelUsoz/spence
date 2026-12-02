import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Clock, Context, Data, Effect, Layer } from 'effect';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import type { AgentQuota, QuotaExtraUsage, QuotaWindow } from '../../src/shared/quota/quota.rpc';
import { Agents } from '../agents/agents';
import { execStdout } from '../agents/exec';
import { PathSources } from '../agents/merged-path';
import type { QuotaAdapter, QuotaAdapterResult } from './port';

export const CLAUDE_AGENT_ID = AgentId.make('claude');
export const CLAUDE_USAGE_ENDPOINT = 'https://api.anthropic.com/api/oauth/usage';
export const CLAUDE_OAUTH_BETA_HEADER = 'oauth-2025-04-20';
const CLAUDE_KEYCHAIN_SERVICE = 'Claude Code-credentials';

export interface ClaudeOAuthCredentials {
  readonly accessToken: string;
  readonly subscriptionType?: string;
  readonly rateLimitTier?: string;
}

export type ClaudeCredentialLookup =
  | { readonly _tag: 'oauth'; readonly credentials: ClaudeOAuthCredentials }
  | { readonly _tag: 'apiKeyOnly' }
  | { readonly _tag: 'missing' }
  | { readonly _tag: 'error'; readonly detail: string };

export interface ClaudeCredentialsShape {
  readonly isInstalled: Effect.Effect<boolean>;
  readonly read: Effect.Effect<ClaudeCredentialLookup>;
}

/** Lowest external I/O seam for reading Claude's local OAuth credentials in main memory. */
export class ClaudeCredentials extends Context.Service<ClaudeCredentials, ClaudeCredentialsShape>()(
  'quota/ClaudeCredentials',
) {}

export interface ClaudeHttpRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface ClaudeHttpResponse {
  readonly status: number;
  readonly body: string;
  readonly retryAfter?: string;
}

export class ClaudeHttpError extends Data.TaggedError('ClaudeHttpError')<{
  readonly reason: 'NetworkError';
  readonly detail: string;
}> {}

export interface ClaudeHttpShape {
  readonly get: (request: ClaudeHttpRequest) => Effect.Effect<ClaudeHttpResponse, ClaudeHttpError>;
}

/** Lowest external I/O seam for querying Anthropic's OAuth usage endpoint. */
export class ClaudeHttp extends Context.Service<ClaudeHttp, ClaudeHttpShape>()(
  'quota/ClaudeHttp',
) {}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const readNonEmptyString = (
  obj: Record<string, unknown>,
  ...keys: ReadonlyArray<string>
): string | undefined => {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
  }
  return undefined;
};

const readFiniteNumber = (
  obj: Record<string, unknown>,
  ...keys: ReadonlyArray<string>
): number | undefined => {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return undefined;
};

const clampPercent = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

/** Parse Claude's `.credentials.json` or macOS Keychain JSON payload in memory. */
export const parseClaudeCredentialsJson = (raw: string): ClaudeOAuthCredentials | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;

  const oauthObj = isRecord(parsed['claudeAiOauth']) ? parsed['claudeAiOauth'] : parsed;
  const accessToken = readNonEmptyString(oauthObj, 'accessToken', 'access_token');
  if (accessToken === undefined) return undefined;

  const subscriptionType = readNonEmptyString(oauthObj, 'subscriptionType', 'subscription_type');
  const rateLimitTier = readNonEmptyString(oauthObj, 'rateLimitTier', 'rate_limit_tier');

  return {
    accessToken,
    ...(subscriptionType !== undefined ? { subscriptionType } : {}),
    ...(rateLimitTier !== undefined ? { rateLimitTier } : {}),
  };
};

const formatPlanLabel = (credentials: ClaudeOAuthCredentials): string | undefined => {
  const tier = credentials.rateLimitTier?.toLowerCase() ?? '';
  if (tier.includes('max_20x')) return 'Max 20x';
  if (tier.includes('max_5x')) return 'Max 5x';

  const sub = credentials.subscriptionType?.trim();
  if (sub === undefined || sub === '') return undefined;
  const lower = sub.toLowerCase();
  if (lower === 'pro') return 'Pro';
  if (lower === 'max') return 'Max';
  if (lower === 'team') return 'Team';
  if (lower === 'enterprise') return 'Enterprise';
  return sub.charAt(0).toUpperCase() + sub.slice(1);
};

const parseRetryAfterMs = (header: string | undefined, nowMs: number): number | undefined => {
  if (header === undefined) return undefined;
  const trimmed = header.trim();
  if (trimmed === '') return undefined;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1000);
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - nowMs;
    return delta > 0 ? delta : undefined;
  }

  return undefined;
};

const parseWindowEntry = (
  raw: unknown,
  id: string,
  label: string,
  scope: QuotaWindow['scope'],
): QuotaWindow | undefined => {
  if (!isRecord(raw)) return undefined;
  const utilization = readFiniteNumber(raw, 'utilization', 'usedPercent', 'used_percent');
  if (utilization === undefined) return undefined;

  const usedPercent = clampPercent(utilization);
  const remainingPercent = clampPercent(100 - utilization);
  const resetsAt = readNonEmptyString(raw, 'resets_at', 'resetsAt');

  return {
    id,
    label,
    scope,
    usedPercent,
    remainingPercent,
    ...(resetsAt !== undefined ? { resetsAt } : {}),
  };
};

const parseExtraUsage = (raw: unknown): QuotaExtraUsage | undefined => {
  if (!isRecord(raw)) return undefined;
  const enabled =
    typeof raw['is_enabled'] === 'boolean'
      ? raw['is_enabled']
      : typeof raw['enabled'] === 'boolean'
        ? raw['enabled']
        : undefined;
  if (enabled === undefined) return undefined;

  const usedCredits = readFiniteNumber(raw, 'used_credits');
  const monthlyLimit = readFiniteNumber(raw, 'monthly_limit');
  const usedAmount =
    usedCredits !== undefined
      ? Math.round(usedCredits) / 100
      : readFiniteNumber(raw, 'usedAmount', 'used_amount');
  const limitAmount =
    monthlyLimit !== undefined
      ? Math.round(monthlyLimit) / 100
      : readFiniteNumber(raw, 'limitAmount', 'limit_amount');
  const currency =
    readNonEmptyString(raw, 'currency') ??
    (usedAmount !== undefined || limitAmount !== undefined ? 'USD' : undefined);
  const label = readNonEmptyString(raw, 'label', 'name');

  return {
    enabled,
    ...(usedAmount !== undefined ? { usedAmount } : {}),
    ...(limitAmount !== undefined ? { limitAmount } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(label !== undefined ? { label } : {}),
  };
};

/** Normalize Anthropic's `/api/oauth/usage` JSON response into `AgentQuota`. */
export const parseClaudeUsageJson = (
  body: string,
  fetchedAt: number,
  plan?: string,
): QuotaAdapterResult => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { _tag: 'transient', detail: 'Invalid JSON returned by Claude usage endpoint.' };
  }

  if (!isRecord(parsed)) {
    return { _tag: 'transient', detail: 'Unexpected payload returned by Claude usage endpoint.' };
  }

  const windows: Array<QuotaWindow> = [];

  const fiveHour = parseWindowEntry(parsed['five_hour'], 'five_hour', '5-hour window', {
    _tag: 'all',
  });
  if (fiveHour !== undefined) windows.push(fiveHour);

  const sevenDay = parseWindowEntry(parsed['seven_day'], 'seven_day', '7-day window', {
    _tag: 'all',
  });
  if (sevenDay !== undefined) windows.push(sevenDay);

  const sevenDaySonnet = parseWindowEntry(
    parsed['seven_day_sonnet'],
    'seven_day_sonnet',
    '7-day Sonnet',
    { _tag: 'model', modelId: 'sonnet', modelLabel: 'Sonnet' },
  );
  if (sevenDaySonnet !== undefined) windows.push(sevenDaySonnet);

  const sevenDayOpus = parseWindowEntry(parsed['seven_day_opus'], 'seven_day_opus', '7-day Opus', {
    _tag: 'model',
    modelId: 'opus',
    modelLabel: 'Opus',
  });
  if (sevenDayOpus !== undefined) windows.push(sevenDayOpus);

  const extraUsage = parseExtraUsage(parsed['extra_usage']);

  const quota: AgentQuota = {
    agentId: CLAUDE_AGENT_ID,
    ...(plan !== undefined ? { plan } : {}),
    windows,
    ...(extraUsage !== undefined ? { extraUsage } : {}),
    fetchedAt,
  };

  return { _tag: 'ok', quota };
};

export const makeClaudeQuotaAdapter = (
  credentials: ClaudeCredentialsShape,
  http: ClaudeHttpShape,
): QuotaAdapter => ({
  agentId: CLAUDE_AGENT_ID,
  fetch: Effect.gen(function* () {
    const installed = yield* credentials.isInstalled;
    if (!installed) {
      return { _tag: 'notInstalled' };
    }

    const lookup = yield* credentials.read;
    switch (lookup._tag) {
      case 'missing':
        return {
          _tag: 'needsLogin',
          detail: 'Sign in to Claude Code with a Claude subscription to view quota.',
        };
      case 'apiKeyOnly':
        return {
          _tag: 'noSubscriptionQuota',
          detail: 'API key — no subscription quota.',
        };
      case 'error':
        return {
          _tag: 'transient',
          detail: lookup.detail,
        };
      case 'oauth':
        break;
    }

    const responseResult = yield* http
      .get({
        url: CLAUDE_USAGE_ENDPOINT,
        headers: {
          Authorization: `Bearer ${lookup.credentials.accessToken}`,
          'anthropic-beta': CLAUDE_OAUTH_BETA_HEADER,
          Accept: 'application/json',
        },
      })
      .pipe(
        Effect.map((response) => ({ _tag: 'response' as const, response })),
        Effect.catchTag('ClaudeHttpError', (err) => Effect.succeed({ _tag: 'err' as const, err })),
      );

    if (responseResult._tag === 'err') {
      return { _tag: 'transient', detail: responseResult.err.detail };
    }

    const { response } = responseResult;
    const now = yield* Clock.currentTimeMillis;

    if (response.status === 401) {
      return {
        _tag: 'needsLogin',
        detail: 'Claude OAuth session expired or revoked. Sign in again in Claude Code.',
      };
    }

    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.retryAfter, now);
      return {
        _tag: 'rateLimited',
        detail: 'Claude quota endpoint rate-limited (HTTP 429).',
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      };
    }

    if (response.status < 200 || response.status >= 300) {
      return {
        _tag: 'transient',
        detail: `Claude quota request failed (HTTP ${response.status}).`,
      };
    }

    return parseClaudeUsageJson(response.body, now, formatPlanLabel(lookup.credentials));
  }),
});

const readCredentialsFile = (): Effect.Effect<string | undefined> =>
  Effect.tryPromise({
    try: () => fs.readFile(path.join(os.homedir(), '.claude', '.credentials.json'), 'utf8'),
    catch: () => undefined,
  }).pipe(Effect.catch(() => Effect.succeed(undefined)));

export const layerClaudeCredentialsLive = Layer.effect(
  ClaudeCredentials,
  Effect.gen(function* () {
    const agents = yield* Agents;
    const { platform, env } = yield* PathSources;

    const isInstalled: Effect.Effect<boolean> = agents.list.pipe(
      Effect.map((listed) => {
        const found = listed.find((a) => a.id === CLAUDE_AGENT_ID);
        return found !== undefined && found.installed;
      }),
    );

    const readRawCredentials: Effect.Effect<string | undefined> = Effect.gen(function* () {
      if (platform === 'darwin') {
        const keychainRaw = yield* execStdout(
          'security',
          ['find-generic-password', '-s', CLAUDE_KEYCHAIN_SERVICE, '-w'],
          env,
          '3 seconds',
        ).pipe(Effect.catch(() => Effect.succeed(undefined)));
        if (keychainRaw !== undefined && keychainRaw.trim() !== '') {
          return keychainRaw;
        }
      }
      return yield* readCredentialsFile();
    });

    const read: Effect.Effect<ClaudeCredentialLookup> = Effect.gen(function* () {
      const raw = yield* readRawCredentials;
      if (raw !== undefined) {
        const parsed = parseClaudeCredentialsJson(raw);
        if (parsed !== undefined) {
          return { _tag: 'oauth', credentials: parsed };
        }
      }

      const apiKey = env['ANTHROPIC_API_KEY'];
      if (typeof apiKey === 'string' && apiKey.trim() !== '') {
        return { _tag: 'apiKeyOnly' };
      }

      return { _tag: 'missing' };
    });

    return { isInstalled, read };
  }),
);

export const layerClaudeHttpLive = Layer.succeed(ClaudeHttp, {
  get: (request) =>
    Effect.tryPromise({
      try: async () => {
        const res = await fetch(request.url, {
          method: 'GET',
          headers: request.headers,
          signal: AbortSignal.timeout(10_000),
        });
        const body = await res.text();
        const retryAfter = res.headers.get('retry-after') ?? undefined;
        return {
          status: res.status,
          body,
          ...(retryAfter !== undefined ? { retryAfter } : {}),
        };
      },
      catch: (err) =>
        new ClaudeHttpError({
          reason: 'NetworkError',
          detail: err instanceof Error ? err.message : 'Network error contacting Claude API.',
        }),
    }),
});
