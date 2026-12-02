import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Clock, Context, Data, Effect, Layer } from 'effect';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import type { AgentQuota, QuotaExtraUsage, QuotaWindow } from '../../src/shared/quota/quota.rpc';
import type { QuotaAdapter, QuotaAdapterResult } from './port';

export const CODEX_AGENT_ID = AgentId.make('codex');
export const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';
const CODEX_FETCH_TIMEOUT_MS = 10_000;

/** Local Codex authentication state read strictly in `main` memory. */
export type CodexAuthState =
  | { readonly _tag: 'oauth'; readonly accessToken: string; readonly accountId?: string }
  | { readonly _tag: 'apiKey' }
  | { readonly _tag: 'missing'; readonly detail?: string }
  | { readonly _tag: 'unreadable'; readonly detail: string };

export interface CodexCredentialReaderShape {
  readonly read: Effect.Effect<CodexAuthState>;
}

/** Injectable port for reading Codex's local auth state without touching disk in tests. */
export class CodexCredentialReader extends Context.Service<
  CodexCredentialReader,
  CodexCredentialReaderShape
>()('quota/CodexCredentialReader') {}

export interface CodexUsageRequest {
  readonly url: string;
  readonly accessToken: string;
  readonly accountId?: string;
}

export interface CodexHttpResponse {
  readonly status: number;
  readonly body: string;
  readonly retryAfterHeader?: string;
}

export class CodexHttpError extends Data.TaggedError('CodexHttpError')<{
  readonly reason: 'NetworkError' | 'Timeout';
  readonly detail: string;
}> {}

export interface CodexHttpTransportShape {
  readonly fetchUsage: (
    request: CodexUsageRequest,
  ) => Effect.Effect<CodexHttpResponse, CodexHttpError>;
}

/** Injectable HTTP transport port for querying Codex's usage endpoint. */
export class CodexHttpTransport extends Context.Service<
  CodexHttpTransport,
  CodexHttpTransportShape
>()('quota/CodexHttpTransport') {}

export interface CodexQuotaAdapterDeps {
  readonly isInstalled: Effect.Effect<boolean>;
  readonly credentials: CodexCredentialReaderShape;
  readonly transport: CodexHttpTransportShape;
}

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

/** Resolve the local Codex auth file path (`$CODEX_HOME/auth.json` or `~/.codex/auth.json`). */
export const resolveCodexAuthPath = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
): string => {
  const codexHome = env['CODEX_HOME']?.trim();
  if (codexHome !== undefined && codexHome !== '') {
    return join(codexHome, 'auth.json');
  }
  return join(home, '.codex', 'auth.json');
};

/** Parse Codex `auth.json` contents into an in-memory `CodexAuthState`. */
export const parseCodexAuthJson = (raw: string, envApiKey?: string): CodexAuthState => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { _tag: 'unreadable', detail: 'Codex auth.json contains invalid JSON.' };
  }

  if (!isRecord(parsed)) {
    return { _tag: 'unreadable', detail: 'Codex auth.json has an unexpected format.' };
  }

  const authMode = readNonEmptyString(parsed, 'auth_mode', 'authMode')?.toLowerCase();
  const tokens = isRecord(parsed['tokens']) ? parsed['tokens'] : undefined;
  const accessToken =
    (tokens !== undefined
      ? readNonEmptyString(tokens, 'access_token', 'accessToken')
      : undefined) ?? readNonEmptyString(parsed, 'access_token', 'accessToken');
  const accountId =
    (tokens !== undefined ? readNonEmptyString(tokens, 'account_id', 'accountId') : undefined) ??
    readNonEmptyString(parsed, 'account_id', 'accountId');

  if (authMode !== 'apikey' && accessToken !== undefined) {
    return {
      _tag: 'oauth',
      accessToken,
      ...(accountId !== undefined ? { accountId } : {}),
    };
  }

  const jsonApiKey = readNonEmptyString(parsed, 'OPENAI_API_KEY', 'openai_api_key', 'apiKey');
  const trimmedEnvKey = envApiKey?.trim();
  if (
    authMode === 'apikey' ||
    jsonApiKey !== undefined ||
    (trimmedEnvKey !== undefined && trimmedEnvKey !== '')
  ) {
    return { _tag: 'apiKey' };
  }

  return { _tag: 'missing' };
};

export const layerCodexCredentialReaderLive = Layer.succeed(CodexCredentialReader, {
  read: Effect.tryPromise({
    try: async (): Promise<CodexAuthState> => {
      const envApiKey = process.env['OPENAI_API_KEY'];
      const authPath = resolveCodexAuthPath();
      try {
        const raw = await readFile(authPath, 'utf8');
        return parseCodexAuthJson(raw, envApiKey);
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : undefined;
        if (code === 'ENOENT') {
          if (envApiKey !== undefined && envApiKey.trim() !== '') {
            return { _tag: 'apiKey' };
          }
          return { _tag: 'missing' };
        }
        return {
          _tag: 'unreadable',
          detail: 'Unable to read Codex auth.json.',
        };
      }
    },
    catch: () => ({ _tag: 'unreadable' as const, detail: 'Unable to read Codex auth.json.' }),
  }).pipe(Effect.catch((fallback) => Effect.succeed(fallback))),
});

export const layerCodexHttpTransportLive = Layer.succeed(CodexHttpTransport, {
  fetchUsage: (request) =>
    Effect.tryPromise({
      try: async (): Promise<CodexHttpResponse> => {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${request.accessToken}`,
          Accept: 'application/json',
        };
        if (request.accountId !== undefined && request.accountId !== '') {
          headers['ChatGPT-Account-Id'] = request.accountId;
        }
        const response = await fetch(request.url, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(CODEX_FETCH_TIMEOUT_MS),
        });
        const body = await response.text();
        const retryAfterHeader = response.headers.get('retry-after') ?? undefined;
        return {
          status: response.status,
          body,
          ...(retryAfterHeader !== undefined ? { retryAfterHeader } : {}),
        };
      },
      catch: (err) => {
        const isTimeout =
          err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        return new CodexHttpError({
          reason: isTimeout ? 'Timeout' : 'NetworkError',
          detail: isTimeout
            ? 'Codex quota request timed out.'
            : 'Unable to reach Codex quota endpoint.',
        });
      },
    }),
});

const formatPlanLabel = (raw: string | undefined): string | undefined => {
  if (raw === undefined) return undefined;
  if (/^[a-z]+$/.test(raw)) {
    return `${raw.charAt(0).toUpperCase()}${raw.slice(1)}`;
  }
  return raw;
};

const formatWindowLabel = (limitWindowSeconds: number | undefined, fallback: string): string => {
  if (limitWindowSeconds === undefined || limitWindowSeconds <= 0) return fallback;
  const days = limitWindowSeconds / 86_400;
  if (Number.isInteger(days) && days >= 1) {
    return days === 1 ? '24-hour window' : `${days}-day window`;
  }
  const hours = limitWindowSeconds / 3_600;
  if (Number.isInteger(hours) && hours >= 1) {
    return `${hours}-hour window`;
  }
  const minutes = Math.round(limitWindowSeconds / 60);
  if (minutes >= 1) {
    return `${minutes}-minute window`;
  }
  return fallback;
};

const parseResetAt = (raw: Record<string, unknown>, fetchedAt: number): string | undefined => {
  const resetAtNum = readFiniteNumber(raw, 'reset_at', 'resetAt');
  if (resetAtNum !== undefined && resetAtNum > 0) {
    const ms = resetAtNum > 1_000_000_000_000 ? resetAtNum : resetAtNum * 1000;
    return new Date(ms).toISOString();
  }
  const resetAtStr = readNonEmptyString(raw, 'reset_at', 'resetAt', 'resets_at', 'resetsAt');
  if (resetAtStr !== undefined) {
    return resetAtStr;
  }
  const resetAfterSec = readFiniteNumber(raw, 'reset_after_seconds', 'resetAfterSeconds');
  if (resetAfterSec !== undefined && resetAfterSec >= 0) {
    return new Date(fetchedAt + resetAfterSec * 1000).toISOString();
  }
  return undefined;
};

const parseCodexWindow = (
  raw: unknown,
  id: string,
  fallbackLabel: string,
  fetchedAt: number,
): QuotaWindow | undefined => {
  if (!isRecord(raw)) return undefined;
  const usedRaw = readFiniteNumber(raw, 'used_percent', 'usedPercent');
  if (usedRaw === undefined) return undefined;

  const usedPercent = clampPercent(usedRaw);
  const remainingPercent = clampPercent(100 - usedPercent);
  const limitWindowSeconds = readFiniteNumber(raw, 'limit_window_seconds', 'limitWindowSeconds');
  const label = formatWindowLabel(limitWindowSeconds, fallbackLabel);
  const resetsAt = parseResetAt(raw, fetchedAt);

  return {
    id,
    label,
    scope: { _tag: 'all' },
    usedPercent,
    remainingPercent,
    ...(resetsAt !== undefined ? { resetsAt } : {}),
  };
};

const parseCredits = (raw: unknown): QuotaExtraUsage | undefined => {
  if (!isRecord(raw)) return undefined;
  const unlimited = raw['unlimited'] === true;
  const hasCredits = raw['has_credits'] === true || raw['hasCredits'] === true;
  const enabled = unlimited || hasCredits;

  const rawBalance = raw['balance'];
  const balanceText =
    typeof rawBalance === 'string' && rawBalance.trim() !== ''
      ? rawBalance.trim()
      : typeof rawBalance === 'number' && Number.isFinite(rawBalance)
        ? String(rawBalance)
        : undefined;

  const label = unlimited
    ? 'Unlimited credits'
    : balanceText !== undefined
      ? `Credits (${balanceText} remaining)`
      : 'Credits';

  return {
    enabled,
    label,
  };
};

/** Parse Codex `/backend-api/wham/usage` JSON body into normalized `AgentQuota`. */
export const parseCodexUsageResponse = (body: string, fetchedAt: number): QuotaAdapterResult => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { _tag: 'transient', detail: 'Invalid JSON returned by Codex quota endpoint.' };
  }

  if (!isRecord(parsed)) {
    return { _tag: 'transient', detail: 'Unexpected payload returned by Codex quota endpoint.' };
  }

  const plan = formatPlanLabel(readNonEmptyString(parsed, 'plan_type', 'planType', 'plan'));
  const windows: Array<QuotaWindow> = [];

  const rateLimit = isRecord(parsed['rate_limit']) ? parsed['rate_limit'] : undefined;
  if (rateLimit !== undefined) {
    const primary = parseCodexWindow(
      rateLimit['primary_window'],
      'primary',
      'Primary window',
      fetchedAt,
    );
    if (primary !== undefined) windows.push(primary);

    const secondary = parseCodexWindow(
      rateLimit['secondary_window'],
      'secondary',
      'Secondary window',
      fetchedAt,
    );
    if (secondary !== undefined) windows.push(secondary);
  }

  const codeReview = isRecord(parsed['code_review_rate_limit'])
    ? parsed['code_review_rate_limit']
    : undefined;
  if (codeReview !== undefined) {
    const reviewWindow = parseCodexWindow(
      codeReview['primary_window'],
      'code-review',
      'Code review',
      fetchedAt,
    );
    if (reviewWindow !== undefined) {
      windows.push({ ...reviewWindow, label: 'Code review' });
    }
  }

  const extraUsage = parseCredits(parsed['credits']);

  const quota: AgentQuota = {
    agentId: CODEX_AGENT_ID,
    ...(plan !== undefined ? { plan } : {}),
    windows,
    ...(extraUsage !== undefined ? { extraUsage } : {}),
    fetchedAt,
  };

  return { _tag: 'ok', quota };
};

export const parseRetryAfterMs = (header: string | undefined, now: number): number | undefined => {
  if (header === undefined) return undefined;
  const trimmed = header.trim();
  if (trimmed === '') return undefined;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - now);
  }
  return undefined;
};

export const makeCodexQuotaAdapter = (deps: CodexQuotaAdapterDeps): QuotaAdapter => ({
  agentId: CODEX_AGENT_ID,
  fetch: Effect.gen(function* () {
    const installed = yield* deps.isInstalled;
    if (!installed) {
      return { _tag: 'notInstalled' };
    }

    const auth = yield* deps.credentials.read;
    switch (auth._tag) {
      case 'missing':
        return {
          _tag: 'needsLogin',
          detail: auth.detail ?? 'Codex is not signed in. Sign in with ChatGPT to view quota.',
        };
      case 'apiKey':
        return {
          _tag: 'noSubscriptionQuota',
          detail: 'API key — no subscription quota',
        };
      case 'unreadable':
        return {
          _tag: 'transient',
          detail: auth.detail,
        };
      case 'oauth':
        break;
    }

    const responseResult = yield* deps.transport
      .fetchUsage({
        url: CODEX_USAGE_URL,
        accessToken: auth.accessToken,
        ...(auth.accountId !== undefined ? { accountId: auth.accountId } : {}),
      })
      .pipe(
        Effect.map((response) => ({ _tag: 'ok' as const, response })),
        Effect.catchTag('CodexHttpError', (err) => Effect.succeed({ _tag: 'err' as const, err })),
      );

    if (responseResult._tag === 'err') {
      return { _tag: 'transient', detail: responseResult.err.detail };
    }

    const { status, body, retryAfterHeader } = responseResult.response;
    const now = yield* Clock.currentTimeMillis;

    if (status === 401 || status === 403) {
      return {
        _tag: 'needsLogin',
        detail: 'Codex session expired or unauthorized. Sign in to Codex again.',
      };
    }

    if (status === 429) {
      const retryAfterMs = parseRetryAfterMs(retryAfterHeader, now);
      return {
        _tag: 'rateLimited',
        detail: 'Codex quota endpoint rate-limited (HTTP 429).',
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      };
    }

    if (status < 200 || status >= 300) {
      return {
        _tag: 'transient',
        detail: `Codex quota request failed (HTTP ${status}).`,
      };
    }

    return parseCodexUsageResponse(body, now);
  }),
});
