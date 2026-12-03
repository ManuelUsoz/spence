import type { AgentId } from '../../shared/agents/agents.rpc';
import type { QuotaWindow } from '../../shared/quota/quota.rpc';

const AGENT_NAMES: Readonly<Record<string, string>> = {
  antigravity: 'Antigravity',
  claude: 'Claude',
  codex: 'Codex',
};

/** Display name for a Catalog Agent id. */
export const formatAgentName = (agentId: AgentId): string =>
  AGENT_NAMES[agentId] ?? agentId.charAt(0).toUpperCase() + agentId.slice(1);

/** Format a duration in milliseconds as a compact human-readable string (e.g. `2d 3h`, `1h 15m`, `5m`, `<1m`). */
export const formatCompactDuration = (diffMs: number): string => {
  if (diffMs < 60_000) return '<1m';
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
};

/** Localized reset countdown for a `QuotaWindow`, falling back to `resetLabel` when no timestamp is present. */
export const formatResetCountdown = (
  window: Pick<QuotaWindow, 'resetsAt' | 'resetLabel'>,
  nowMs: number,
): string | null => {
  if (window.resetsAt !== undefined && window.resetsAt !== '') {
    const targetMs = Date.parse(window.resetsAt);
    if (!Number.isNaN(targetMs)) {
      const diffMs = Math.max(0, targetMs - nowMs);
      if (diffMs === 0) {
        return $localize`:@@quota.resetsNow:Resets now`;
      }
      if (diffMs < 60_000) {
        return $localize`:@@quota.resetsSoon:Resets in <1m`;
      }
      const duration = formatCompactDuration(diffMs);
      return $localize`:@@quota.resetsIn:Resets in ${duration}:duration:`;
    }
  }
  if (window.resetLabel !== undefined && window.resetLabel !== '') {
    return window.resetLabel;
  }
  return null;
};
