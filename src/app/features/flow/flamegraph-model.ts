import type { FlamegraphNode, FlamegraphStatus, FlamegraphTokenBreakdown } from '@ui/flamegraph';
import type {
  PermissionRequestId,
  SessionId,
  SessionStreamItem,
  Step,
  StepId,
  StepStatus,
  ThoughtId,
  TranscriptEvent,
  TurnId,
  TurnOutcome,
  TurnUsage,
  WorkerInfo,
} from '../../../shared/sessions/sessions.rpc';
import { resolveWorkerParentTurnId } from '../../../shared/sessions/worker-parent-turn';

const MIN_MODEL_GAP_MS = 50;

export interface FlamegraphTurn {
  readonly turnId: TurnId;
  readonly index: number;
  readonly label: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly status: FlamegraphStatus;
  readonly usage?: TurnUsage;
  readonly hasAgentText: boolean;
}

export interface FlamegraphThought {
  readonly id: ThoughtId;
  readonly turnId: TurnId;
  readonly text: string;
  readonly startedAt: number;
  readonly endedAt: number;
}

export interface FlamegraphPermissionWait {
  readonly id: PermissionRequestId;
  readonly turnId: TurnId;
  readonly stepId: StepId;
  readonly requestedAt: number;
  readonly resolvedAt: number | null;
}

export interface FlamegraphTranscriptState {
  readonly turns: ReadonlyArray<FlamegraphTurn>;
  readonly steps: ReadonlyArray<Step>;
  readonly stepFallbackAt: ReadonlyMap<StepId, number>;
  readonly thoughts: ReadonlyArray<FlamegraphThought>;
  readonly permissions: ReadonlyArray<FlamegraphPermissionWait>;
  readonly workers: ReadonlyArray<WorkerInfo>;
}

export const emptyFlamegraphState: FlamegraphTranscriptState = {
  turns: [],
  steps: [],
  stepFallbackAt: new Map(),
  thoughts: [],
  permissions: [],
  workers: [],
};

const outcomeToStatus = (outcome: TurnOutcome): FlamegraphStatus => {
  switch (outcome._tag) {
    case 'done':
      return 'done';
    case 'cancelled':
      return 'cancelled';
    case 'refused':
    case 'cutShort':
    case 'failed':
      return 'failed';
  }
};

const stepStatusToFlamegraph = (status: StepStatus): FlamegraphStatus => {
  switch (status) {
    case 'pending':
    case 'running':
      return 'running';
    case 'done':
      return 'done';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
};

const workerStateToFlamegraph = (state: WorkerInfo['state']): FlamegraphStatus => {
  switch (state) {
    case 'running':
      return 'running';
    case 'requiresAction':
      return 'waiting';
    case 'idle':
    case 'unknown':
      return 'done';
  }
};

const snippet = (text: string, max = 36): string => {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
};

const applyTranscript = (
  state: FlamegraphTranscriptState,
  event: TranscriptEvent,
): FlamegraphTranscriptState => {
  const item = event.item;
  switch (item._tag) {
    case 'TurnStarted': {
      if (state.turns.some((t) => t.turnId === item.turnId)) return state;
      const index = state.turns.length + 1;
      const turn: FlamegraphTurn = {
        turnId: item.turnId,
        index,
        label: `Turn ${index}`,
        startedAt: event.at,
        endedAt: null,
        status: 'running',
        hasAgentText: false,
      };
      return { ...state, turns: [...state.turns, turn] };
    }

    case 'Message': {
      const idx = state.turns.findIndex((t) => t.turnId === item.turnId);
      if (idx === -1) return state;
      const current = state.turns[idx];
      if (current === undefined) return state;
      if (
        item.role === 'user' &&
        item.steer !== true &&
        current.label === `Turn ${current.index}`
      ) {
        const textPart = item.parts.find((p) => p._tag === 'text');
        if (textPart !== undefined && textPart.text.trim().length > 0) {
          const turns = [...state.turns];
          turns[idx] = { ...current, label: `Turn ${current.index} · ${snippet(textPart.text)}` };
          return { ...state, turns };
        }
      }
      if (item.role === 'agent' && !current.hasAgentText) {
        const turns = [...state.turns];
        turns[idx] = { ...current, hasAgentText: true };
        return { ...state, turns };
      }
      return state;
    }

    case 'TurnEnded': {
      const idx = state.turns.findIndex((t) => t.turnId === item.turnId);
      if (idx === -1) return state;
      const current = state.turns[idx];
      if (current === undefined) return state;
      const turns = [...state.turns];
      turns[idx] = {
        ...current,
        endedAt: event.at,
        status: outcomeToStatus(item.outcome),
        ...(item.usage === undefined ? {} : { usage: item.usage }),
      };
      return { ...state, turns };
    }

    case 'Step': {
      const idx = state.steps.findIndex((s) => s.id === item.id);
      const steps = [...state.steps];
      if (idx === -1) {
        steps.push(item);
      } else {
        steps[idx] = item;
      }
      let stepFallbackAt = state.stepFallbackAt;
      if (!stepFallbackAt.has(item.id)) {
        const nextMap = new Map(stepFallbackAt);
        nextMap.set(item.id, event.at);
        stepFallbackAt = nextMap;
      }
      return { ...state, steps, stepFallbackAt };
    }

    case 'StepDelta': {
      const idx = state.steps.findIndex((s) => s.id === item.id);
      if (idx === -1) return state;
      const existing = state.steps[idx];
      if (existing === undefined) return state;
      const steps = [...state.steps];
      steps[idx] = {
        ...existing,
        output: existing.output + item.output,
        ...(item.truncated === undefined ? {} : { outputTruncated: item.truncated }),
      };
      return { ...state, steps };
    }

    case 'Thought': {
      const idx = state.thoughts.findIndex((t) => t.id === item.id);
      const thoughts = [...state.thoughts];
      if (idx === -1) {
        thoughts.push({
          id: item.id,
          turnId: item.turnId,
          text: item.text,
          startedAt: event.at,
          endedAt: event.at,
        });
      } else {
        const existing = thoughts[idx];
        if (existing !== undefined) {
          thoughts[idx] = { ...existing, text: item.text, endedAt: event.at };
        }
      }
      return { ...state, thoughts };
    }

    case 'ThoughtDelta': {
      const idx = state.thoughts.findIndex((t) => t.id === item.id);
      if (idx === -1) return state;
      const existing = state.thoughts[idx];
      if (existing === undefined) return state;
      const thoughts = [...state.thoughts];
      thoughts[idx] = {
        ...existing,
        text: existing.text + item.text,
        endedAt: event.at,
      };
      return { ...state, thoughts };
    }

    case 'PermissionRequest': {
      const idx = state.permissions.findIndex((p) => p.id === item.id);
      const permissions = [...state.permissions];
      if (idx === -1) {
        permissions.push({
          id: item.id,
          turnId: item.turnId,
          stepId: item.stepId,
          requestedAt: event.at,
          resolvedAt: item.state._tag === 'pending' ? null : event.at,
        });
      } else {
        const existing = permissions[idx];
        if (
          existing !== undefined &&
          existing.resolvedAt === null &&
          item.state._tag !== 'pending'
        ) {
          permissions[idx] = { ...existing, resolvedAt: event.at };
        }
      }
      return { ...state, permissions };
    }

    case 'MessageDelta':
    case 'Plan':
    case 'Compaction':
    case 'HandoffBoundary':
    case 'ContextCleared':
    case 'Notice':
      return state;
  }
};

export const applyFlamegraphEvent = (
  state: FlamegraphTranscriptState,
  item: SessionStreamItem,
): FlamegraphTranscriptState => {
  switch (item._tag) {
    case 'Transcript':
      return applyTranscript(state, item.event);
    case 'Live':
      return {
        ...state,
        workers: item.state.workers ?? state.workers,
      };
    case 'TranscriptReset':
      return { ...emptyFlamegraphState, workers: state.workers };
  }
};

const usageTokens = (usage: TurnUsage | undefined): number => {
  if (usage === undefined) return 0;
  if (usage.totalTokens !== undefined) return usage.totalTokens;
  return (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) + (usage.thoughtTokens ?? 0);
};

const toTokenBreakdown = (usage: TurnUsage | undefined): FlamegraphTokenBreakdown | undefined => {
  if (usage === undefined) return undefined;
  return {
    ...(usage.inputTokens === undefined ? {} : { input: usage.inputTokens }),
    ...(usage.outputTokens === undefined ? {} : { output: usage.outputTokens }),
    ...(usage.cachedTokens === undefined ? {} : { cached: usage.cachedTokens }),
    ...(usage.thoughtTokens === undefined ? {} : { thought: usage.thoughtTokens }),
  };
};

const stepLabel = (step: Step): string => {
  const title = step.title.trim();
  if (step.kind === 'execute') {
    const cmd = (step.input ?? title).trim();
    return cmd.length > 0 ? `Bash · ${snippet(cmd, 28)}` : 'Bash';
  }
  if (title.length > 0) return snippet(title, 30);
  const firstFile = step.files[0];
  if (firstFile !== undefined)
    return `${step.kind} · ${firstFile.split(/[\\/]/).at(-1) ?? firstFile}`;
  return step.kind;
};

interface Interval {
  readonly startMs: number;
  readonly endMs: number;
}

const mergeIntervals = (intervals: ReadonlyArray<Interval>): ReadonlyArray<Interval> => {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs);
  const merged: Interval[] = [];
  for (const current of sorted) {
    const last = merged.at(-1);
    if (last === undefined || current.startMs > last.endMs) {
      merged.push(current);
    } else if (current.endMs > last.endMs) {
      merged[merged.length - 1] = { startMs: last.startMs, endMs: current.endMs };
    }
  }
  return merged;
};

const buildTurnChildren = (
  turn: FlamegraphTurn,
  state: FlamegraphTranscriptState,
  workerStates: ReadonlyMap<SessionId, FlamegraphTranscriptState>,
  attachedWorkers: ReadonlyArray<WorkerInfo>,
  nowMs: number,
  visitedWorkers: ReadonlySet<SessionId>,
): { readonly children: ReadonlyArray<FlamegraphNode>; readonly workerTokens: number } => {
  const turnEnd = turn.endedAt ?? nowMs;
  const steps = state.steps.filter((s) => s.turnId === turn.turnId);
  const stepById = new Map<StepId, Step>(steps.map((s) => [s.id, s]));
  const permissions = state.permissions.filter((p) => p.turnId === turn.turnId);
  const thoughts = state.thoughts.filter((t) => t.turnId === turn.turnId);

  const nonModelNodes: FlamegraphNode[] = [];
  const coveredIntervals: Interval[] = [];

  for (const step of steps) {
    const startMs = step.startedAt ?? state.stepFallbackAt.get(step.id) ?? turn.startedAt;
    const isRunning = step.status === 'running' || step.status === 'pending';
    const endMs = Math.max(startMs, isRunning ? nowMs : (step.endedAt ?? startMs));
    nonModelNodes.push({
      id: `step:${step.id}`,
      label: stepLabel(step),
      category: 'tool',
      startMs,
      endMs,
      tokens: 0,
      status: stepStatusToFlamegraph(step.status),
      children: [],
    });
    coveredIntervals.push({ startMs, endMs });
  }

  for (const perm of permissions) {
    const step = stepById.get(perm.stepId);
    const startMs = perm.requestedAt;
    const endMs = Math.max(startMs, perm.resolvedAt ?? nowMs);
    const target = step !== undefined ? snippet(step.title || step.kind, 22) : 'approval';
    nonModelNodes.push({
      id: `perm:${perm.id}`,
      label: `Permission: ${target}`,
      category: 'waiting',
      startMs,
      endMs,
      tokens: 0,
      status: perm.resolvedAt === null ? 'waiting' : 'done',
      children: [],
    });
    coveredIntervals.push({ startMs, endMs });
  }

  let workerTokens = 0;
  for (const worker of attachedWorkers) {
    if (visitedWorkers.has(worker.sessionId)) continue;
    const nextVisited = new Set(visitedWorkers);
    nextVisited.add(worker.sessionId);

    const wState = workerStates.get(worker.sessionId);
    const wStart = worker.startedAt ?? wState?.turns[0]?.startedAt ?? turn.startedAt;
    let wEnd =
      worker.state === 'running' || worker.state === 'requiresAction'
        ? nowMs
        : (turn.endedAt ?? wStart);
    let wChildren: ReadonlyArray<FlamegraphNode> = [];
    let wTokens = 0;

    if (wState !== undefined && wState.turns.length > 0) {
      const builtWorkerTurns = buildTurns(wState, workerStates, nowMs, nextVisited);
      const lastTurnEnd = builtWorkerTurns.reduce((max, t) => Math.max(max, t.endMs), wStart);
      wEnd = Math.max(wStart, worker.state === 'running' ? nowMs : lastTurnEnd);
      wTokens = builtWorkerTurns.reduce((sum, t) => sum + t.tokens, 0);
      // Flatten single-turn worker children directly under the Subagent bar (matches reference design).
      wChildren =
        builtWorkerTurns.length === 1 ? (builtWorkerTurns[0]?.children ?? []) : builtWorkerTurns;
    }

    workerTokens += wTokens;
    nonModelNodes.push({
      id: `worker:${worker.sessionId}`,
      label: worker.title || 'Subagent',
      category: 'subagent',
      startMs: wStart,
      endMs: Math.max(wStart, wEnd),
      tokens: wTokens,
      status: workerStateToFlamegraph(worker.state),
      children: wChildren,
    });
    coveredIntervals.push({ startMs: wStart, endMs: Math.max(wStart, wEnd) });
  }

  // Compute Model spans from uncovered intervals between Turn start and Turn end.
  const mergedCovered = mergeIntervals(coveredIntervals);
  const modelSpans: Array<{ startMs: number; endMs: number; label: string }> = [];
  let cursor = turn.startedAt;
  for (const interval of mergedCovered) {
    if (interval.startMs - cursor >= MIN_MODEL_GAP_MS) {
      const hasThought = thoughts.some(
        (t) => t.startedAt >= cursor - 50 && t.startedAt <= interval.startMs,
      );
      const label = modelSpans.length === 0 && hasThought ? 'Plan' : 'Model';
      modelSpans.push({ startMs: cursor, endMs: interval.startMs, label });
    }
    cursor = Math.max(cursor, interval.endMs);
  }
  if (turnEnd - cursor >= MIN_MODEL_GAP_MS) {
    const label =
      modelSpans.length === 0 && nonModelNodes.length === 0
        ? thoughts.length > 0
          ? 'Plan'
          : 'Model'
        : turn.hasAgentText
          ? 'Writing'
          : 'Model';
    modelSpans.push({ startMs: cursor, endMs: turnEnd, label });
  }

  const ownTokens = usageTokens(turn.usage);
  const totalModelMs = modelSpans.reduce((sum, span) => sum + (span.endMs - span.startMs), 0);
  const breakdown = toTokenBreakdown(turn.usage);

  const modelNodes: FlamegraphNode[] = modelSpans.map((span, idx) => {
    const spanMs = span.endMs - span.startMs;
    const spanTokens =
      ownTokens > 0 && totalModelMs > 0 ? Math.round((spanMs / totalModelMs) * ownTokens) : 0;
    return {
      id: `model:${turn.turnId}:${idx}`,
      label: span.label,
      category: 'model',
      startMs: span.startMs,
      endMs: span.endMs,
      tokens: spanTokens,
      status: turn.endedAt === null && idx === modelSpans.length - 1 ? 'running' : 'done',
      ...(breakdown === undefined ? {} : { tokenBreakdown: breakdown }),
      children: [],
    };
  });

  const children = [...nonModelNodes, ...modelNodes].sort((a, b) => a.startMs - b.startMs);
  return { children, workerTokens };
};

const buildTurns = (
  state: FlamegraphTranscriptState,
  workerStates: ReadonlyMap<SessionId, FlamegraphTranscriptState>,
  nowMs: number,
  visitedWorkers: ReadonlySet<SessionId>,
): ReadonlyArray<FlamegraphNode> => {
  const workersByTurn = new Map<TurnId, WorkerInfo[]>();
  for (const worker of state.workers) {
    const parentTurnId = resolveWorkerParentTurnId(
      {
        ...(worker.turnId === undefined ? {} : { parentTurnId: worker.turnId }),
        ...(worker.startedAt === undefined ? {} : { createdAt: worker.startedAt }),
      },
      state.turns,
    );
    if (parentTurnId === null) continue;
    const list = workersByTurn.get(parentTurnId);
    if (list === undefined) workersByTurn.set(parentTurnId, [worker]);
    else list.push(worker);
  }

  return state.turns.map((turn) => {
    const attached = workersByTurn.get(turn.turnId) ?? [];
    const { children, workerTokens } = buildTurnChildren(
      turn,
      state,
      workerStates,
      attached,
      nowMs,
      visitedWorkers,
    );
    const childMaxEnd = children.reduce((max, c) => Math.max(max, c.endMs), turn.startedAt);
    const endMs = Math.max(turn.endedAt ?? nowMs, childMaxEnd);
    const tokens = usageTokens(turn.usage) + workerTokens;
    const breakdown = toTokenBreakdown(turn.usage);
    return {
      id: `turn:${turn.turnId}`,
      label: turn.label,
      category: 'turn',
      startMs: turn.startedAt,
      endMs,
      tokens,
      status: turn.status,
      ...(breakdown === undefined ? {} : { tokenBreakdown: breakdown }),
      children,
    };
  });
};

/**
 * Builds the top-level `Session` flamegraph tree from the main Session's transcript state
 * and any loaded Worker transcript states. Returns `null` when no Turns exist yet.
 */
export const buildSessionFlamegraph = (
  mainState: FlamegraphTranscriptState,
  workerStates: ReadonlyMap<SessionId, FlamegraphTranscriptState>,
  nowMs: number,
): FlamegraphNode | null => {
  if (mainState.turns.length === 0) return null;
  const turns = buildTurns(mainState, workerStates, nowMs, new Set());
  const startMs = turns[0]?.startMs ?? nowMs;
  const endMs = turns.reduce((max, t) => Math.max(max, t.endMs), startMs);
  const totalTokens = turns.reduce((sum, t) => sum + t.tokens, 0);
  const isRunning = turns.some((t) => t.status === 'running');
  return {
    id: 'session:root',
    label: 'Session',
    category: 'session',
    startMs,
    endMs,
    tokens: totalTokens,
    status: isRunning ? 'running' : 'done',
    children: turns,
  };
};
