import { Effect } from 'effect';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import type { Agents } from '../agents/agents';
import type { QuotaAdapter } from './port';

/**
 * Placeholder adapter for Agents whose vendor Quota adapter is not wired yet (#331 Claude, #332 Codex).
 * Reports `notInstalled` when the Agent is absent and a quiet `noSubscriptionQuota` status when installed.
 */
export const makePlaceholderQuotaAdapter = (
  agentId: AgentId,
  agents: typeof Agents.Service,
): QuotaAdapter => ({
  agentId,
  fetch: Effect.gen(function* () {
    const listed = yield* agents.list;
    const found = listed.find((a) => a.id === agentId);
    if (found === undefined || !found.installed) {
      return { _tag: 'notInstalled' };
    }
    return {
      _tag: 'noSubscriptionQuota',
      detail: 'Subscription quota adapter coming soon.',
    };
  }),
});

export const CLAUDE_AGENT_ID = AgentId.make('claude');
export const CODEX_AGENT_ID = AgentId.make('codex');
