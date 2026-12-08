import type { CostByCurrency, UsageRollup } from '../../shared/sessions/sessions.rpc';

/** Formats a token count into a compact human-readable string (`1.2k`, `3.4M`). */
export const formatCompactTokenCount = (tokens: number, locale: string): string => {
  if (tokens >= 1_000_000) {
    const val = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 2,
    }).format(tokens / 1_000_000);
    return `${val}M`;
  }
  if (tokens >= 1_000) {
    const val = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(tokens / 1_000);
    return `${val}k`;
  }
  return new Intl.NumberFormat(locale).format(tokens);
};

/** Formats an elapsed duration in milliseconds into a compact human-readable label. */
export const formatUsageDuration = (durationMs: number): string => {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
};

/** Formats a single currency amount. */
export const formatCurrencyAmount = (cost: CostByCurrency, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: cost.currency,
      minimumFractionDigits: cost.amount > 0 && cost.amount < 0.01 ? 4 : 2,
      maximumFractionDigits: cost.amount > 0 && cost.amount < 0.01 ? 4 : 3,
    }).format(cost.amount);
  } catch {
    return `${cost.amount.toFixed(4)} ${cost.currency}`;
  }
};

/** Formats all currency totals in a `UsageRollup` as a compact ` · `-joined string, or `null` when empty. */
export const formatUsageCosts = (
  costs: ReadonlyArray<CostByCurrency>,
  locale: string,
): string | null => {
  if (costs.length === 0) return null;
  return costs.map((cost) => formatCurrencyAmount(cost, locale)).join(' · ');
};

/** Formats a compact one-line summary of tokens and cost for a `UsageRollup`. */
export const formatUsageRollupTokensAndCost = (
  rollup: UsageRollup,
  locale: string,
): string | null => {
  const parts: string[] = [];
  if (rollup.totalTokens > 0) {
    parts.push(`${formatCompactTokenCount(rollup.totalTokens, locale)} tok`);
  }
  const costs = formatUsageCosts(rollup.costs, locale);
  if (costs !== null) parts.push(costs);
  return parts.length > 0 ? parts.join(' · ') : null;
};
