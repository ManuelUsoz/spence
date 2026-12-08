import type {
  AgentStatus,
  CostByCurrency,
  LastTurn,
  LiveState,
  MessageSender,
  PermissionRequestId,
  QueuedMessage,
  SessionStatus,
  TranscriptItem,
  TurnId,
  TurnOutcome,
  UsageRollup,
} from '../../src/shared/sessions/sessions.rpc';
import type { StoredEvent } from './transcript-file';

export type FoldableItem = TranscriptItem | StoredEvent['item'];

/**
 * Whether a Message from another Session asks for the user's answer here: when its sender said so, or when it came
 * from another Project, unless a person sent it (a person's own Cross-device message needs nobody's answer).
 */
export const asksUser = (from: MessageSender): boolean =>
  from.needsUser === true ||
  (from.exchangeId === undefined && from.projectName !== undefined && from.by !== 'person');

/** Incremental status, last-Turn, usage rollup, and workflow verification state folded from a Session's Transcript. */
export interface TranscriptStatusFold {
  readonly empty: boolean;
  readonly openTurn: TurnId | undefined;
  readonly pendingPermissions: ReadonlySet<PermissionRequestId>;
  readonly asked: boolean;
  readonly lastFailed: boolean;
  readonly lastTurn: LastTurn | undefined;
  readonly workflowTurns: ReadonlyMap<TurnId, TurnId>;
  readonly workflowTurnIds: ReadonlySet<TurnId>;
  readonly workflowOutcomes: ReadonlyMap<TurnId, TurnOutcome>;
  readonly usage: UsageRollup;
}

/** Mutable accumulator owned by `SessionStore` for O(1) incremental folding under its lock. */
export interface MutableStatusFold {
  empty: boolean;
  openTurn: TurnId | undefined;
  openTurnStartedAt: number | undefined;
  readonly pendingPermissions: Set<PermissionRequestId>;
  asked: boolean;
  lastFailed: boolean;
  lastTurn: LastTurn | undefined;
  readonly workflowTurns: Map<TurnId, TurnId>;
  readonly workflowTurnIds: Set<TurnId>;
  readonly workflowOutcomes: Map<TurnId, TurnOutcome>;
  turns: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  readonly costs: Map<string, number>;
}

const EMPTY_SET: ReadonlySet<never> = new Set<never>();
const EMPTY_MAP: ReadonlyMap<never, never> = new Map<never, never>();
const EMPTY_COSTS: ReadonlyArray<CostByCurrency> = [];

export const EMPTY_USAGE_ROLLUP: UsageRollup = {
  turns: 0,
  durationMs: 0,
  inputTokens: 0,
  outputTokens: 0,
  cachedTokens: 0,
  thoughtTokens: 0,
  totalTokens: 0,
  costs: EMPTY_COSTS,
};

export const emptyUsageRollup = (): UsageRollup => EMPTY_USAGE_ROLLUP;

/** Merges two cumulative usage rollups, combining costs per currency in alphabetical order. */
export const mergeUsageRollups = (a: UsageRollup, b: UsageRollup): UsageRollup => {
  if (a.turns === 0 && a.totalTokens === 0 && a.costs.length === 0) return b;
  if (b.turns === 0 && b.totalTokens === 0 && b.costs.length === 0) return a;
  const costMap = new Map<string, number>();
  for (const entry of a.costs) {
    costMap.set(entry.currency, (costMap.get(entry.currency) ?? 0) + entry.amount);
  }
  for (const entry of b.costs) {
    costMap.set(entry.currency, (costMap.get(entry.currency) ?? 0) + entry.amount);
  }
  const costs: CostByCurrency[] = [...costMap.entries()]
    .sort(([c1], [c2]) => c1.localeCompare(c2))
    .map(([currency, amount]) => ({ currency, amount }));
  return {
    turns: a.turns + b.turns,
    durationMs: a.durationMs + b.durationMs,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedTokens: a.cachedTokens + b.cachedTokens,
    thoughtTokens: a.thoughtTokens + b.thoughtTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    costs,
  };
};

const EMPTY_FOLD: TranscriptStatusFold = {
  empty: true,
  openTurn: undefined,
  pendingPermissions: EMPTY_SET,
  asked: false,
  lastFailed: false,
  lastTurn: undefined,
  workflowTurns: EMPTY_MAP,
  workflowTurnIds: EMPTY_SET,
  workflowOutcomes: EMPTY_MAP,
  usage: EMPTY_USAGE_ROLLUP,
};

export const emptyStatusFold = (): TranscriptStatusFold => EMPTY_FOLD;

export const createMutableStatusFold = (): MutableStatusFold => ({
  empty: true,
  openTurn: undefined,
  openTurnStartedAt: undefined,
  pendingPermissions: new Set(),
  asked: false,
  lastFailed: false,
  lastTurn: undefined,
  workflowTurns: new Map(),
  workflowTurnIds: new Set(),
  workflowOutcomes: new Map(),
  turns: 0,
  durationMs: 0,
  inputTokens: 0,
  outputTokens: 0,
  cachedTokens: 0,
  thoughtTokens: 0,
  totalTokens: 0,
  costs: new Map(),
});

export const applyStatusFold = (fold: MutableStatusFold, item: FoldableItem, ts?: number): void => {
  fold.empty = false;
  switch (item._tag) {
    case 'Message':
      if (item.role === 'user') {
        if (item.from === undefined) fold.asked = false;
        else if (asksUser(item.from)) fold.asked = true;
      }
      return;
    case 'ContextCleared':
      fold.openTurn = undefined;
      fold.openTurnStartedAt = undefined;
      fold.asked = false;
      fold.lastFailed = false;
      fold.lastTurn = undefined;
      fold.pendingPermissions.clear();
      return;
    case 'TurnStarted':
      fold.openTurn = item.turnId;
      fold.openTurnStartedAt = ts;
      fold.lastFailed = false;
      fold.pendingPermissions.clear();
      if (item.workflow !== undefined) {
        fold.workflowTurns.set(item.verificationOf ?? item.turnId, item.turnId);
        fold.workflowTurnIds.add(item.turnId);
      }
      return;
    case 'TurnEnded':
      if (fold.openTurn === item.turnId) fold.openTurn = undefined;
      fold.turns += 1;
      if (
        fold.openTurnStartedAt !== undefined &&
        ts !== undefined &&
        ts >= fold.openTurnStartedAt
      ) {
        fold.durationMs += ts - fold.openTurnStartedAt;
      }
      fold.openTurnStartedAt = undefined;
      if (item.usage !== undefined) {
        if (item.usage.inputTokens !== undefined) fold.inputTokens += item.usage.inputTokens;
        if (item.usage.outputTokens !== undefined) fold.outputTokens += item.usage.outputTokens;
        if (item.usage.cachedTokens !== undefined) fold.cachedTokens += item.usage.cachedTokens;
        if (item.usage.thoughtTokens !== undefined) fold.thoughtTokens += item.usage.thoughtTokens;
        const turnTotal =
          item.usage.totalTokens ??
          (item.usage.inputTokens !== undefined || item.usage.outputTokens !== undefined
            ? (item.usage.inputTokens ?? 0) + (item.usage.outputTokens ?? 0)
            : 0);
        fold.totalTokens += turnTotal;
        if (item.usage.cost !== undefined) {
          fold.costs.set(
            item.usage.cost.currency,
            (fold.costs.get(item.usage.cost.currency) ?? 0) + item.usage.cost.amount,
          );
        }
      }
      fold.lastTurn = { turnId: item.turnId, outcome: item.outcome._tag };
      fold.lastFailed = item.outcome._tag === 'failed';
      fold.pendingPermissions.clear();
      if (fold.workflowTurnIds.has(item.turnId)) {
        fold.workflowOutcomes.set(item.turnId, item.outcome);
      }
      return;
    case 'PermissionRequest':
      if (item.state._tag === 'pending') fold.pendingPermissions.add(item.id);
      else fold.pendingPermissions.delete(item.id);
      return;
    case 'Compaction':
    case 'HandoffBoundary':
    case 'MessageDelta':
    case 'Notice':
    case 'Plan':
    case 'Step':
    case 'StepDelta':
    case 'Thought':
    case 'ThoughtDelta':
      return;
  }
};

export const snapshotStatusFold = (fold: MutableStatusFold): TranscriptStatusFold => ({
  empty: fold.empty,
  openTurn: fold.openTurn,
  pendingPermissions:
    fold.pendingPermissions.size === 0 ? EMPTY_SET : new Set(fold.pendingPermissions),
  asked: fold.asked,
  lastFailed: fold.lastFailed,
  lastTurn: fold.lastTurn,
  workflowTurns: fold.workflowTurns.size === 0 ? EMPTY_MAP : new Map(fold.workflowTurns),
  workflowTurnIds: fold.workflowTurnIds.size === 0 ? EMPTY_SET : new Set(fold.workflowTurnIds),
  workflowOutcomes: fold.workflowOutcomes.size === 0 ? EMPTY_MAP : new Map(fold.workflowOutcomes),
  usage:
    fold.turns === 0 && fold.totalTokens === 0 && fold.costs.size === 0
      ? EMPTY_USAGE_ROLLUP
      : {
          turns: fold.turns,
          durationMs: fold.durationMs,
          inputTokens: fold.inputTokens,
          outputTokens: fold.outputTokens,
          cachedTokens: fold.cachedTokens,
          thoughtTokens: fold.thoughtTokens,
          totalTokens: fold.totalTokens,
          costs:
            fold.costs.size === 0
              ? EMPTY_COSTS
              : [...fold.costs.entries()]
                  .sort(([c1], [c2]) => c1.localeCompare(c2))
                  .map(([currency, amount]) => ({ currency, amount })),
        },
});

/**
 * Derives the unified `SessionStatus` with precedence:
 * archived (`idle`) > `blocked` > `error` > `working` > `idle`.
 */
export const deriveSessionStatus = (input: {
  readonly archived: boolean;
  readonly fold: TranscriptStatusFold;
  readonly queue?: ReadonlyArray<QueuedMessage>;
  readonly browserHandoffPending?: boolean;
  readonly agentStatus: AgentStatus;
  readonly working: boolean;
  readonly openInRun: boolean;
}): SessionStatus => {
  if (input.archived) return 'idle';
  const interruptedUnopened = !input.openInRun && input.fold.openTurn !== undefined;
  const pendingCount = interruptedUnopened ? 0 : input.fold.pendingPermissions.size;
  const hasQueuedAsk =
    input.queue?.some((item) => item.from !== undefined && asksUser(item.from)) === true;
  if (
    pendingCount > 0 ||
    input.browserHandoffPending === true ||
    input.fold.asked ||
    hasQueuedAsk
  ) {
    return 'blocked';
  }
  const failed = interruptedUnopened || input.fold.lastFailed;
  if (failed || input.agentStatus === 'stopped') return 'error';
  if (input.working) return 'working';
  return 'idle';
};

/** Computes eligible workflow verification retries from the incrementally folded Transcript state. */
export const verificationRetriesFromFold = (
  fold: TranscriptStatusFold,
  records: ReadonlyArray<{
    readonly turnId: TurnId;
    readonly phase: 'preparing' | 'implementing' | 'verifying';
  }>,
): NonNullable<LiveState['verificationRetries']> => {
  if (records.length === 0) return [];
  return records.flatMap(({ turnId: originalTurnId, phase }) => {
    const turnId = fold.workflowTurns.get(originalTurnId);
    if (turnId === undefined) return [];
    const outcome = fold.workflowOutcomes.get(turnId);
    const interrupted = outcome?._tag === 'failed' && outcome.reason === 'interrupted';
    const incomplete =
      (phase === 'verifying' || turnId !== originalTurnId) &&
      (outcome?._tag === 'failed' || outcome?._tag === 'cancelled');
    return incomplete || (interrupted && phase === 'implementing')
      ? [{ turnId, originalTurnId }]
      : [];
  });
};
