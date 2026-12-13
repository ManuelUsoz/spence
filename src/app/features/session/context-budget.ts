import type {
  ContextUsage,
  ContextUsageReading,
  TurnCost,
  TurnUsage,
} from '../../../shared/sessions/sessions.rpc';

export interface ContextNudgeState {
  readonly percent: number;
  readonly used: number;
}

export interface ContextNudgeScope {
  readonly sessionId: string;
  readonly agentContextId: string;
  readonly model: string;
  readonly threshold: number;
}

const CONTEXT_NUDGE_DISMISSALS_KEY = 'spence:context-nudge-dismissals';

interface StoredNudgeDismissal {
  readonly agentContextId: string;
  readonly model: string;
  readonly threshold: number;
}

const readDismissals = (): Record<string, StoredNudgeDismissal> => {
  try {
    const raw = globalThis.localStorage?.getItem(CONTEXT_NUDGE_DISMISSALS_KEY);
    if (raw === null || raw === undefined || raw === '') return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const result: Record<string, StoredNudgeDismissal> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as Record<string, unknown>)['agentContextId'] === 'string' &&
        typeof (value as Record<string, unknown>)['model'] === 'string' &&
        typeof (value as Record<string, unknown>)['threshold'] === 'number'
      ) {
        result[key] = {
          agentContextId: (value as Record<string, unknown>)['agentContextId'] as string,
          model: (value as Record<string, unknown>)['model'] as string,
          threshold: (value as Record<string, unknown>)['threshold'] as number,
        };
      }
    }
    return result;
  } catch {
    return {};
  }
};

const writeDismissals = (map: Record<string, StoredNudgeDismissal>): void => {
  try {
    globalThis.localStorage?.setItem(CONTEXT_NUDGE_DISMISSALS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or unavailable storage in restricted environments.
  }
};

/** Returns true when the Composer context nudge has been dismissed for this exact scope. */
export const isContextNudgeDismissed = (scope: ContextNudgeScope): boolean => {
  const stored = readDismissals()[scope.sessionId];
  if (stored === undefined) return false;
  return (
    stored.agentContextId === scope.agentContextId &&
    stored.model === scope.model &&
    stored.threshold === scope.threshold
  );
};

/** Persists dismissal of the Composer context nudge for the current Session, Agent context, Model, and threshold. */
export const dismissContextNudge = (scope: ContextNudgeScope): void => {
  const map = readDismissals();
  map[scope.sessionId] = {
    agentContextId: scope.agentContextId,
    model: scope.model,
    threshold: scope.threshold,
  };
  writeDismissals(map);
};

/** Clears any persisted nudge dismissal for the given Session so future crossings re-arm. */
export const clearContextNudgeDismissal = (sessionId: string): void => {
  const map = readDismissals();
  if (!(sessionId in map)) return;
  delete map[sessionId];
  writeDismissals(map);
};

export interface AttachmentBudgetSummary {
  readonly label: string;
  readonly nearCap: boolean;
}

/** Returns nudge metadata when reported context usage reaches or exceeds the configured percentage threshold. */
export const contextNudgeState = (
  usage: ContextUsage | undefined,
  threshold: number | null,
): ContextNudgeState | null => {
  if (
    threshold === null ||
    usage === undefined ||
    usage._tag !== 'reported' ||
    usage.capacity <= 0
  ) {
    return null;
  }
  const pct = (usage.used / usage.capacity) * 100;
  if (pct < threshold) return null;
  return { percent: Math.round(pct), used: usage.used };
};

/** Conservative character-based token estimate (~4 chars/token) for attachment and budget hints. */
export const estimateTokens = (chars: number): number => (chars <= 0 ? 0 : Math.ceil(chars / 4));

/** Formats a byte count into a compact human-readable size (`B`, `KB`, `MB`). */
export const formatByteSize = (bytes: number): string => {
  if (bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * Compact size and cap summary for all pending Composer attachments (`@` PRs, images, quotes, large pastes).
 * Returns `null` when nothing is attached.
 */
export const composerAttachmentBudget = (input: {
  readonly imageCount: number;
  readonly maxImages: number | null;
  readonly imageBytes: number;
  readonly prCount: number;
  readonly maxPrs: number;
  readonly quoteCount: number;
  readonly maxQuotes: number;
  readonly quoteChars: number;
  readonly pasteCount: number;
  readonly maxPastes: number;
  readonly pasteChars: number;
  readonly diffCommentCount?: number;
  readonly maxDiffComments?: number;
  readonly diffCommentChars?: number;
  readonly contextCount?: number;
}): AttachmentBudgetSummary | null => {
  const diffCommentCount = input.diffCommentCount ?? 0;
  const maxDiffComments = input.maxDiffComments ?? 30;
  const diffCommentChars = input.diffCommentChars ?? 0;
  const contextCount = input.contextCount ?? 0;
  const totalCount =
    input.imageCount +
    input.prCount +
    contextCount +
    input.quoteCount +
    input.pasteCount +
    diffCommentCount;
  if (totalCount === 0) return null;

  const parts: string[] = [];
  if (input.prCount > 0) {
    parts.push(`${input.prCount}/${input.maxPrs} PRs`);
  }
  if (contextCount > 0) {
    parts.push(`${contextCount}/${input.maxPrs} context`);
  }
  if (input.imageCount > 0) {
    parts.push(
      input.maxImages !== null && input.maxImages > 0
        ? `${input.imageCount}/${input.maxImages} img`
        : `${input.imageCount} img`,
    );
  }
  if (input.quoteCount > 0) {
    parts.push(`${input.quoteCount}/${input.maxQuotes} quotes`);
  }
  if (input.pasteCount > 0) {
    parts.push(`${input.pasteCount}/${input.maxPastes} pastes`);
  }
  if (diffCommentCount > 0) {
    parts.push(`${diffCommentCount}/${maxDiffComments} comments`);
  }

  const approxBytes = input.imageBytes + input.quoteChars + input.pasteChars + diffCommentChars;
  if (approxBytes > 0) {
    parts.push(`~${formatByteSize(approxBytes)}`);
  }

  const nearCap =
    (input.prCount + contextCount) / input.maxPrs >= 0.8 ||
    input.quoteCount / input.maxQuotes >= 0.8 ||
    input.pasteCount / input.maxPastes >= 0.8 ||
    diffCommentCount / maxDiffComments >= 0.8 ||
    (input.maxImages !== null && input.maxImages > 0 && input.imageCount / input.maxImages >= 0.8);

  return { label: parts.join(' · '), nearCap };
};

const formatCompactTokens = (tokens: number, locale: string): string => {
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

const formatCost = (cost: TurnCost, locale: string): string => {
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

/** Compact usage label shown beside Turn duration on the folded Receipt trigger line. */
export const formatTurnUsageSummary = (
  usage: TurnUsage | undefined,
  locale: string,
): string | null => {
  if (usage === undefined) return null;
  const parts: string[] = [];
  const total =
    usage.totalTokens ??
    (usage.inputTokens !== undefined || usage.outputTokens !== undefined
      ? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)
      : undefined);
  if (total !== undefined) {
    parts.push(`${formatCompactTokens(total, locale)} tok`);
  } else if (usage.cachedTokens !== undefined) {
    parts.push(`${formatCompactTokens(usage.cachedTokens, locale)} cached`);
  } else if (usage.thoughtTokens !== undefined) {
    parts.push(`${formatCompactTokens(usage.thoughtTokens, locale)} thought`);
  }
  if (usage.cost !== undefined) {
    parts.push(formatCost(usage.cost, locale));
  }
  return parts.length > 0 ? parts.join(' · ') : null;
};

/** Detailed token & cost breakdown shown inside an expanded Turn Receipt. */
export const formatTurnUsageDetail = (
  usage: TurnUsage | undefined,
  locale: string,
): string | null => {
  if (usage === undefined) return null;
  const fmt = new Intl.NumberFormat(locale);
  const parts: string[] = [];
  if (usage.inputTokens !== undefined) {
    parts.push(`${fmt.format(usage.inputTokens)} in`);
  }
  if (usage.outputTokens !== undefined) {
    parts.push(`${fmt.format(usage.outputTokens)} out`);
  }
  if (usage.cachedTokens !== undefined) {
    parts.push(`${fmt.format(usage.cachedTokens)} cached`);
  }
  if (usage.thoughtTokens !== undefined) {
    parts.push(`${fmt.format(usage.thoughtTokens)} thought`);
  }
  if (usage.cost !== undefined) {
    parts.push(formatCost(usage.cost, locale));
  }
  return parts.length > 0 ? parts.join(' · ') : null;
};

/** Compact formatted Context usage reading for Turn Receipts (`10.0k / 200.0k (5%)` or `12.5k tok`). */
export const formatContextUsageReading = (reading: ContextUsageReading, locale: string): string => {
  const used = formatCompactTokens(reading.used, locale);
  if (reading.capacity !== undefined && reading.capacity > 0) {
    const capacity = formatCompactTokens(reading.capacity, locale);
    const pct = Math.round((reading.used / reading.capacity) * 100);
    return `${used} / ${capacity} (${pct}%)`;
  }
  return `${used} tok`;
};
