import { Context, type Effect } from 'effect';
import type { AgentId } from '../../src/shared/agents/agents.rpc';
import type { AgentQuota } from '../../src/shared/quota/quota.rpc';

/** Raw result returned by a vendor Quota adapter behind the Quota port. */
export type QuotaAdapterResult =
  | { readonly _tag: 'ok'; readonly quota: AgentQuota }
  | { readonly _tag: 'notInstalled' }
  | { readonly _tag: 'needsLogin'; readonly detail?: string }
  | { readonly _tag: 'noSubscriptionQuota'; readonly detail?: string }
  | {
      readonly _tag: 'updateRequired';
      readonly minimumVersion: string;
      readonly installedVersion?: string;
    }
  | { readonly _tag: 'rateLimited'; readonly detail: string; readonly retryAfterMs?: number }
  | { readonly _tag: 'transient'; readonly detail: string };

/** One vendor adapter behind the main-process Quota port. */
export interface QuotaAdapter {
  readonly agentId: AgentId;
  readonly fetch: Effect.Effect<QuotaAdapterResult>;
}

/** Ordered list of vendor Quota adapters (matching the Agent catalog). */
export class QuotaAdapters extends Context.Service<QuotaAdapters, ReadonlyArray<QuotaAdapter>>()(
  'quota/QuotaAdapters',
) {}
