import { Clock, Context, Data, Effect, Layer, Option } from 'effect';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import type { AgentQuota, QuotaExtraUsage, QuotaWindow } from '../../src/shared/quota/quota.rpc';
import { execStdout, system32 } from '../agents/exec';
import { buildLaunch } from '../agents/launch';
import { MergedPath, PathSources } from '../agents/merged-path';
import { resolveExecutable, resolveNativeOverride } from '../agents/resolve';
import { parseSemver, qualifyVersion } from '../agents/version';
import { Settings } from '../settings/settings';
import type { QuotaAdapter, QuotaAdapterResult } from './port';

export const ANTIGRAVITY_AGENT_ID = AgentId.make('antigravity');
export const ANTIGRAVITY_QUOTA_MIN_VERSION = '1.5.22';

export class AntigravityExecError extends Data.TaggedError('AntigravityExecError')<{
  readonly reason: 'ExecFailed';
  readonly detail: string;
  readonly stderr?: string;
  readonly code?: number;
}> {}

export interface AntigravityExecShape {
  readonly resolveBinary: Effect.Effect<Option.Option<string>>;
  readonly checkVersion: (binaryPath: string) => Effect.Effect<Option.Option<string>>;
  readonly runUsage: (binaryPath: string) => Effect.Effect<string, AntigravityExecError>;
}

/** Lowest external I/O seam for invoking the native `agy` binary. */
export class AntigravityExec extends Context.Service<AntigravityExec, AntigravityExecShape>()(
  'quota/AntigravityExec',
) {}

export const layerAntigravityExecLive = Layer.effect(
  AntigravityExec,
  Effect.gen(function* () {
    const mergedPath = yield* MergedPath;
    const { platform, env } = yield* PathSources;
    const settingsOption = yield* Effect.serviceOption(Settings);
    const comSpec = env['ComSpec'] ?? system32(env, 'cmd.exe');

    const resolveBinary: Effect.Effect<Option.Option<string>> = Effect.gen(function* () {
      const currentSettings = Option.isSome(settingsOption)
        ? yield* settingsOption.value.get
        : undefined;
      const override = currentSettings?.agents?.[ANTIGRAVITY_AGENT_ID]?.binaryPath;

      if (override !== undefined && override.trim() !== '') {
        const res = yield* resolveNativeOverride(override.trim(), platform);
        if (res._tag === 'Valid') {
          return Option.some(res.path);
        }
        return Option.none();
      }

      const pathValue = yield* mergedPath.get;
      return yield* resolveExecutable('agy', pathValue, platform);
    });

    const checkVersion = (binaryPath: string): Effect.Effect<Option.Option<string>> =>
      buildLaunch(binaryPath, ['--version'], platform, comSpec).pipe(
        Effect.flatMap((launch) =>
          execStdout(launch.command, launch.args, env, '3 seconds', {
            windowsVerbatimArguments: launch.windowsVerbatimArguments,
          }),
        ),
        Effect.map((stdout) => {
          const parsed = parseSemver(stdout);
          return parsed === undefined
            ? Option.none()
            : Option.some(`${parsed[0]}.${parsed[1]}.${parsed[2]}`);
        }),
        Effect.catch(() => Effect.succeed(Option.none())),
      );

    const runUsage = (binaryPath: string): Effect.Effect<string, AntigravityExecError> =>
      buildLaunch(binaryPath, ['usage', '--json'], platform, comSpec).pipe(
        Effect.mapError(
          (err) =>
            new AntigravityExecError({
              reason: 'ExecFailed',
              detail: String(err),
            }),
        ),
        Effect.flatMap((launch) =>
          execStdout(launch.command, launch.args, env, '10 seconds', {
            windowsVerbatimArguments: launch.windowsVerbatimArguments,
          }).pipe(
            Effect.mapError((err) => {
              const stderr = typeof err.stderr === 'string' ? err.stderr.trim() : undefined;
              const code = typeof err.code === 'number' ? err.code : undefined;
              return new AntigravityExecError({
                reason: 'ExecFailed',
                detail: stderr || err.message || 'agy usage --json failed',
                ...(stderr !== undefined && stderr !== '' ? { stderr } : {}),
                ...(code !== undefined ? { code } : {}),
              });
            }),
          ),
        ),
      );

    return { resolveBinary, checkVersion, runUsage };
  }),
);

const clampPercent = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const readString = (
  obj: Record<string, unknown>,
  ...keys: ReadonlyArray<string>
): string | undefined => {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
  }
  return undefined;
};

const readNumber = (
  obj: Record<string, unknown>,
  ...keys: ReadonlyArray<string>
): number | undefined => {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return undefined;
};

const parseWindow = (raw: unknown, index: number): QuotaWindow | undefined => {
  if (!isRecord(raw)) return undefined;
  const remainingRaw = readNumber(
    raw,
    'remainingPercent',
    'remaining_percent',
    'remainingPercentage',
    'remaining_percentage',
  );
  const usedRaw = readNumber(
    raw,
    'usedPercent',
    'used_percent',
    'usedPercentage',
    'used_percentage',
    'utilization',
  );

  if (remainingRaw === undefined && usedRaw === undefined) return undefined;

  const remainingPercent =
    remainingRaw !== undefined ? clampPercent(remainingRaw) : clampPercent(100 - (usedRaw ?? 0));
  const usedPercent =
    usedRaw !== undefined ? clampPercent(usedRaw) : clampPercent(100 - remainingPercent);

  const modelId = readString(raw, 'modelId', 'model_id', 'model');
  const modelLabel = readString(raw, 'modelLabel', 'model_label', 'modelName', 'model_name');
  const label =
    readString(raw, 'label', 'name', 'title') ?? modelLabel ?? modelId ?? `Window ${index + 1}`;
  const id =
    readString(raw, 'id', 'key') ??
    (modelId !== undefined ? `model:${modelId}` : `window-${index}`);
  const resetsAt = readString(raw, 'resetsAt', 'resets_at', 'resetAt', 'reset_at');
  const resetLabel = readString(raw, 'resetLabel', 'reset_label', 'resetIn', 'reset_in');

  const scope =
    modelId !== undefined
      ? {
          _tag: 'model' as const,
          modelId,
          ...(modelLabel !== undefined ? { modelLabel } : {}),
        }
      : { _tag: 'all' as const };

  return {
    id,
    label,
    scope,
    usedPercent,
    remainingPercent,
    ...(resetsAt !== undefined ? { resetsAt } : {}),
    ...(resetLabel !== undefined ? { resetLabel } : {}),
  };
};

const parseExtraUsage = (raw: unknown): QuotaExtraUsage | undefined => {
  if (!isRecord(raw)) return undefined;
  const enabled = typeof raw['enabled'] === 'boolean' ? raw['enabled'] : true;
  const usedAmount = readNumber(raw, 'usedAmount', 'used_amount', 'used');
  const limitAmount = readNumber(raw, 'limitAmount', 'limit_amount', 'limit');
  const currency = readString(raw, 'currency');
  const label = readString(raw, 'label', 'name');
  return {
    enabled,
    ...(usedAmount !== undefined ? { usedAmount } : {}),
    ...(limitAmount !== undefined ? { limitAmount } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(label !== undefined ? { label } : {}),
  };
};

/** Parse `agy usage --json` stdout into normalized `AgentQuota`. */
export const parseAntigravityUsageJson = (
  stdout: string,
  fetchedAt: number,
): QuotaAdapterResult => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { _tag: 'transient', detail: 'Invalid JSON returned by agy usage --json.' };
  }

  if (!isRecord(parsed)) {
    return { _tag: 'transient', detail: 'Unexpected payload returned by agy usage --json.' };
  }

  const plan = readString(parsed, 'plan', 'tier', 'subscription', 'subscriptionTier');
  const rawWindows = Array.isArray(parsed['windows'])
    ? parsed['windows']
    : Array.isArray(parsed['models'])
      ? parsed['models']
      : Array.isArray(parsed['quotas'])
        ? parsed['quotas']
        : [];

  const windows: Array<QuotaWindow> = [];
  for (let i = 0; i < rawWindows.length; i++) {
    const w = parseWindow(rawWindows[i], i);
    if (w !== undefined) windows.push(w);
  }

  const extraUsage = parseExtraUsage(parsed['extraUsage'] ?? parsed['extra_usage']);

  const quota: AgentQuota = {
    agentId: ANTIGRAVITY_AGENT_ID,
    ...(plan !== undefined ? { plan } : {}),
    windows,
    ...(extraUsage !== undefined ? { extraUsage } : {}),
    fetchedAt,
  };

  return { _tag: 'ok', quota };
};

const classifyExecError = (
  err: AntigravityExecError,
  installedVersion: string | undefined,
): QuotaAdapterResult => {
  const combined = `${err.detail} ${err.stderr ?? ''}`.toLowerCase();

  if (
    combined.includes('401') ||
    combined.includes('unauthenticated') ||
    combined.includes('not logged in') ||
    combined.includes('needs login') ||
    combined.includes('login required') ||
    combined.includes('sign in')
  ) {
    return { _tag: 'needsLogin', detail: err.detail };
  }

  if (
    combined.includes('429') ||
    combined.includes('rate limit') ||
    combined.includes('too many requests')
  ) {
    return { _tag: 'rateLimited', detail: err.detail };
  }

  if (
    combined.includes('unknown command') ||
    combined.includes('unrecognized') ||
    combined.includes('invalid command')
  ) {
    return {
      _tag: 'updateRequired',
      minimumVersion: ANTIGRAVITY_QUOTA_MIN_VERSION,
      ...(installedVersion !== undefined ? { installedVersion } : {}),
    };
  }

  return { _tag: 'transient', detail: err.detail };
};

export const makeAntigravityQuotaAdapter = (exec: AntigravityExecShape): QuotaAdapter => ({
  agentId: ANTIGRAVITY_AGENT_ID,
  fetch: Effect.gen(function* () {
    const binaryOption = yield* exec.resolveBinary;
    if (Option.isNone(binaryOption)) {
      return { _tag: 'notInstalled' };
    }
    const binaryPath = binaryOption.value;

    const versionOption = yield* exec.checkVersion(binaryPath);
    const installedVersion = Option.getOrUndefined(versionOption);
    if (installedVersion !== undefined) {
      const qualified = qualifyVersion(installedVersion, {
        kind: 'min',
        version: ANTIGRAVITY_QUOTA_MIN_VERSION,
      });
      if (qualified !== 'qualified') {
        return {
          _tag: 'updateRequired',
          minimumVersion: ANTIGRAVITY_QUOTA_MIN_VERSION,
          installedVersion,
        };
      }
    }

    const stdoutResult = yield* exec.runUsage(binaryPath).pipe(
      Effect.map((stdout) => ({ _tag: 'stdout' as const, stdout })),
      Effect.catchTag('AntigravityExecError', (err) =>
        Effect.succeed({ _tag: 'err' as const, err }),
      ),
    );

    if (stdoutResult._tag === 'err') {
      return classifyExecError(stdoutResult.err, installedVersion);
    }

    const now = yield* Clock.currentTimeMillis;
    return parseAntigravityUsageJson(stdoutResult.stdout, now);
  }),
});
