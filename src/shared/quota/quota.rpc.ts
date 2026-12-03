import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { AgentId } from '../agents/agents.rpc';

/** Whether a Quota window applies to all Models of the Agent or a specific Model pool. */
export const QuotaWindowScopeAll = Schema.Struct({
  _tag: Schema.Literal('all'),
}).annotate({ identifier: 'QuotaWindowScopeAll' });

export const QuotaWindowScopeModel = Schema.Struct({
  _tag: Schema.Literal('model'),
  modelId: Schema.String,
  modelLabel: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'QuotaWindowScopeModel' });

export const QuotaWindowScope = Schema.Union([QuotaWindowScopeAll, QuotaWindowScopeModel]).annotate(
  { identifier: 'QuotaWindowScope' },
);
export type QuotaWindowScope = typeof QuotaWindowScope.Type;

/** A single rate-limit window (e.g. 5-hour rolling, 7-day cap, or per-Model pool). */
export const QuotaWindow = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  scope: QuotaWindowScope,
  /** Percentage of the window consumed, 0..100. */
  usedPercent: Schema.Number,
  /** Percentage of the window remaining, 0..100. */
  remainingPercent: Schema.Number,
  /** ISO 8601 timestamp when the window resets, when reported by the vendor. */
  resetsAt: Schema.optionalKey(Schema.String),
  /** Optional fallback reset description when the vendor does not report a timestamp. */
  resetLabel: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'QuotaWindow' });
export type QuotaWindow = typeof QuotaWindow.Type;

/** Paid overage or extra-usage credit details when reported by an Agent. */
export const QuotaExtraUsage = Schema.Struct({
  enabled: Schema.Boolean,
  usedAmount: Schema.optionalKey(Schema.Number),
  limitAmount: Schema.optionalKey(Schema.Number),
  currency: Schema.optionalKey(Schema.String),
  label: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'QuotaExtraUsage' });
export type QuotaExtraUsage = typeof QuotaExtraUsage.Type;

/** Normalized Subscription Quota reading for one Catalog Agent. */
export const AgentQuota = Schema.Struct({
  agentId: AgentId,
  /** Subscription tier label (e.g. "Pro", "Max", "Plus"), when reported by the vendor. */
  subscriptionLabel: Schema.optionalKey(Schema.String),
  windows: Schema.Array(QuotaWindow),
  extraUsage: Schema.optionalKey(QuotaExtraUsage),
  /** Epoch milliseconds when this reading was fetched. */
  fetchedAt: Schema.Number,
}).annotate({ identifier: 'AgentQuota' });
export type AgentQuota = typeof AgentQuota.Type;

/** Attached to a cached `available` reading when a subsequent refresh failed or hit a rate limit. */
export const QuotaStaleInfo = Schema.Struct({
  reason: Schema.Literals(['rateLimited', 'transient']),
  detail: Schema.String,
  retryAfterMs: Schema.optionalKey(Schema.Number),
  /** Epoch milliseconds when the refresh failed. */
  failedAt: Schema.Number,
}).annotate({ identifier: 'QuotaStaleInfo' });
export type QuotaStaleInfo = typeof QuotaStaleInfo.Type;

export const AgentQuotaAvailable = Schema.Struct({
  _tag: Schema.Literal('available'),
  quota: AgentQuota,
  stale: Schema.optionalKey(QuotaStaleInfo),
}).annotate({ identifier: 'AgentQuotaAvailable' });

export const AgentQuotaNotInstalled = Schema.Struct({
  _tag: Schema.Literal('notInstalled'),
  agentId: AgentId,
}).annotate({ identifier: 'AgentQuotaNotInstalled' });

export const AgentQuotaNeedsLogin = Schema.Struct({
  _tag: Schema.Literal('needsLogin'),
  agentId: AgentId,
  detail: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'AgentQuotaNeedsLogin' });

export const AgentQuotaNoSubscription = Schema.Struct({
  _tag: Schema.Literal('noSubscriptionQuota'),
  agentId: AgentId,
  detail: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'AgentQuotaNoSubscription' });

export const AgentQuotaUpdateRequired = Schema.Struct({
  _tag: Schema.Literal('updateRequired'),
  agentId: AgentId,
  minimumVersion: Schema.String,
  installedVersion: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'AgentQuotaUpdateRequired' });

export const AgentQuotaError = Schema.Struct({
  _tag: Schema.Literal('error'),
  agentId: AgentId,
  detail: Schema.String,
  retryAfterMs: Schema.optionalKey(Schema.Number),
}).annotate({ identifier: 'AgentQuotaError' });

/** Explicit status for one Catalog Agent's Subscription Quota. */
export const AgentQuotaStatus = Schema.Union([
  AgentQuotaAvailable,
  AgentQuotaNotInstalled,
  AgentQuotaNeedsLogin,
  AgentQuotaNoSubscription,
  AgentQuotaUpdateRequired,
  AgentQuotaError,
]).annotate({ identifier: 'AgentQuotaStatus' });
export type AgentQuotaStatus = typeof AgentQuotaStatus.Type;

/** Extract the `AgentId` from any `AgentQuotaStatus` variant. */
export const agentIdOfQuotaStatus = (status: AgentQuotaStatus): AgentId =>
  status._tag === 'available' ? status.quota.agentId : status.agentId;

/** Snapshot of Subscription Quota across all Catalog Agents on one Device. */
export const QuotaSnapshot = Schema.Struct({
  agents: Schema.Array(AgentQuotaStatus),
  fetchedAt: Schema.Number,
}).annotate({ identifier: 'QuotaSnapshot' });
export type QuotaSnapshot = typeof QuotaSnapshot.Type;

/** Device-scoped RPCs for reading Subscription Quota. */
export const QuotaRpcs = RpcGroup.make(
  Rpc.make('Quota.snapshot', {
    payload: Schema.Struct({
      force: Schema.optionalKey(Schema.Boolean),
    }),
    success: QuotaSnapshot,
  }),
  Rpc.make('Quota.forAgent', {
    payload: Schema.Struct({
      agentId: AgentId,
      force: Schema.optionalKey(Schema.Boolean),
    }),
    success: AgentQuotaStatus,
  }),
);
