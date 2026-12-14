import type { FlowPillStatus, FlowTimelineDivider, FlowTimelinePill } from '@ui/flow-timeline';
import type { AgentId } from '../../../shared/agents/agents.rpc';
import type {
  ContextUsage,
  ForkTarget,
  SessionStreamItem,
  TranscriptEvent,
  TurnId,
  TurnOutcome,
  WorkerInfo,
} from '../../../shared/sessions/sessions.rpc';
import { resolveWorkerParentTurnId } from '../../../shared/sessions/worker-parent-turn';

export interface SessionFlowTurn {
  readonly turnId: TurnId;
  readonly index: number;
  readonly label: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly status: FlowPillStatus;
  readonly agentId?: AgentId;
  readonly model?: string;
  readonly agentModelBadge?: string;
}

export interface SessionFlowState {
  readonly turns: ReadonlyArray<SessionFlowTurn>;
  readonly dividers: ReadonlyArray<FlowTimelineDivider>;
  readonly workers: ReadonlyArray<WorkerInfo>;
  readonly forks: ReadonlyArray<ForkTarget>;
  readonly contextUsage: ContextUsage | null;
  readonly lastSeq: number;
  readonly generation: number;
  readonly hasSnapshot: boolean;
}

export const emptySessionFlow: SessionFlowState = {
  turns: [],
  dividers: [],
  workers: [],
  forks: [],
  contextUsage: null,
  lastSeq: 0,
  generation: 0,
  hasSnapshot: false,
};

const outcomeToStatus = (outcome: TurnOutcome): FlowPillStatus => {
  switch (outcome._tag) {
    case 'done':
      return 'done';
    case 'cancelled':
      return 'cancelled';
    case 'refused':
    case 'cutShort':
      return 'warning';
    case 'failed':
      return 'failed';
  }
};

const formatAgentModelChange = (
  prev: SessionFlowTurn | undefined,
  agentId: AgentId | undefined,
  model: string | undefined,
): string | undefined => {
  if (prev === undefined) return undefined;
  const agentChanged = agentId !== undefined && agentId !== prev.agentId;
  const modelChanged = model !== undefined && model !== prev.model;
  if (!agentChanged && !modelChanged) return undefined;
  if (agentChanged && model !== undefined) return `${agentId} · ${model}`;
  if (modelChanged && model !== undefined) return model;
  if (agentChanged && agentId !== undefined) return agentId;
  return undefined;
};

const firstTextSnippet = (text: string): string => {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (trimmed.length <= 36) return trimmed;
  return `${trimmed.slice(0, 35)}…`;
};

const applyTranscriptEvent = (
  state: SessionFlowState,
  event: TranscriptEvent,
): SessionFlowState => {
  const nextSeq = Math.max(state.lastSeq, event.seq);
  const item = event.item;

  switch (item._tag) {
    case 'TurnStarted': {
      const existing = state.turns.find((t) => t.turnId === item.turnId);
      if (existing !== undefined) return { ...state, lastSeq: nextSeq };
      const prev = state.turns[state.turns.length - 1];
      const index = state.turns.length + 1;
      const badge = formatAgentModelChange(prev, item.agentId, item.model);
      const turn: SessionFlowTurn = {
        turnId: item.turnId,
        index,
        label: `Turn ${index}`,
        startedAt: event.at,
        endedAt: null,
        status: 'running',
        ...(item.agentId === undefined ? {} : { agentId: item.agentId }),
        ...(item.model === undefined ? {} : { model: item.model }),
        ...(badge === undefined ? {} : { agentModelBadge: badge }),
      };
      return { ...state, turns: [...state.turns, turn], lastSeq: nextSeq };
    }

    case 'Message': {
      if (item.role !== 'user' || item.steer === true) return { ...state, lastSeq: nextSeq };
      const idx = state.turns.findIndex((t) => t.turnId === item.turnId);
      if (idx === -1) return { ...state, lastSeq: nextSeq };
      const current = state.turns[idx];
      if (current === undefined || current.label !== `Turn ${current.index}`) {
        return { ...state, lastSeq: nextSeq };
      }
      const textPart = item.parts.find((p) => p._tag === 'text');
      if (textPart === undefined || textPart.text.trim().length === 0) {
        return { ...state, lastSeq: nextSeq };
      }
      const turns = [...state.turns];
      turns[idx] = { ...current, label: firstTextSnippet(textPart.text) };
      return { ...state, turns, lastSeq: nextSeq };
    }

    case 'TurnEnded': {
      const idx = state.turns.findIndex((t) => t.turnId === item.turnId);
      if (idx === -1) return { ...state, lastSeq: nextSeq };
      const current = state.turns[idx];
      if (current === undefined) return { ...state, lastSeq: nextSeq };
      const turns = [...state.turns];
      turns[idx] = {
        ...current,
        endedAt: event.at,
        status: outcomeToStatus(item.outcome),
      };
      return { ...state, turns, lastSeq: nextSeq };
    }

    case 'Compaction': {
      const id = `compaction:${item.id}`;
      const label = item.status === 'running' ? 'Compacting…' : 'Compacted';
      const existingIdx = state.dividers.findIndex((d) => d.id === id);
      const divider: FlowTimelineDivider = {
        id,
        atMs: event.at,
        label,
        kind: 'compaction',
      };
      if (existingIdx !== -1) {
        const dividers = [...state.dividers];
        dividers[existingIdx] = divider;
        return { ...state, dividers, lastSeq: nextSeq };
      }
      return { ...state, dividers: [...state.dividers, divider], lastSeq: nextSeq };
    }

    case 'HandoffBoundary': {
      const id = `handoff:${event.seq}`;
      const divider: FlowTimelineDivider = {
        id,
        atMs: event.at,
        label: 'Summary handoff',
        kind: 'handoff',
      };
      return { ...state, dividers: [...state.dividers, divider], lastSeq: nextSeq };
    }

    case 'ContextCleared': {
      const id = `cleared:${event.seq}`;
      const divider: FlowTimelineDivider = {
        id,
        atMs: event.at,
        label: item.reason === 'lost' ? 'Context lost' : 'Context cleared',
        kind: 'cleared',
      };
      return { ...state, dividers: [...state.dividers, divider], lastSeq: nextSeq };
    }

    case 'MessageDelta':
    case 'Thought':
    case 'ThoughtDelta':
    case 'Step':
    case 'StepDelta':
    case 'Plan':
    case 'PermissionRequest':
    case 'Notice':
      return { ...state, lastSeq: nextSeq };
  }
};

export const applySessionFlowEvent = (
  state: SessionFlowState,
  item: SessionStreamItem,
): SessionFlowState => {
  switch (item._tag) {
    case 'Transcript':
      return applyTranscriptEvent(state, item.event);
    case 'Live':
      return {
        ...state,
        contextUsage: item.state.contextUsage ?? state.contextUsage,
        workers: item.state.workers ?? state.workers,
        forks: item.state.forks ?? state.forks,
        hasSnapshot: true,
      };
    case 'TranscriptReset':
      return {
        ...emptySessionFlow,
        generation: item.generation,
        contextUsage: state.contextUsage,
        workers: state.workers,
        forks: state.forks,
        hasSnapshot: state.hasSnapshot,
      };
  }
};

const workerStateToStatus = (state: WorkerInfo['state']): FlowPillStatus => {
  switch (state) {
    case 'running':
      return 'running';
    case 'requiresAction':
      return 'warning';
    case 'idle':
      return 'done';
    case 'unknown':
      return 'neutral';
  }
};

const formatShortDuration = (startMs: number, endMs: number | null): string | undefined => {
  if (endMs === null) return undefined;
  const sec = Math.max(0, Math.round((endMs - startMs) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min}m ${rem}s` : `${min}m`;
};

export const toTimelinePills = (
  turns: ReadonlyArray<SessionFlowTurn>,
  workers: ReadonlyArray<WorkerInfo> = [],
  forks: ReadonlyArray<ForkTarget> = [],
): ReadonlyArray<FlowTimelinePill> => {
  const pills: Array<FlowTimelinePill> = turns.map((turn) => {
    const durationLabel = formatShortDuration(turn.startedAt, turn.endedAt);
    return {
      id: turn.turnId,
      label: turn.label,
      kind: 'turn',
      status: turn.status,
      startMs: turn.startedAt,
      endMs: turn.endedAt,
      lane: 0,
      rewindable: true,
      jumpable: true,
      ...(durationLabel === undefined ? {} : { durationLabel }),
      ...(turn.agentModelBadge === undefined ? {} : { badge: turn.agentModelBadge }),
    };
  });

  const turnById = new Map<TurnId, SessionFlowTurn>(turns.map((t) => [t.turnId, t]));
  const rootStartMs = turns[0]?.startedAt ?? 0;
  const laneCountByAnchor = new Map<string, number>();
  const nextLaneFor = (anchorKey: string): number => {
    const lane = (laneCountByAnchor.get(anchorKey) ?? 0) + 1;
    laneCountByAnchor.set(anchorKey, lane);
    return lane;
  };

  for (const worker of workers) {
    const parentTurnId = resolveWorkerParentTurnId(
      {
        ...(worker.turnId === undefined ? {} : { parentTurnId: worker.turnId }),
        ...(worker.startedAt === undefined ? {} : { createdAt: worker.startedAt }),
      },
      turns,
    );
    const parentTurn = parentTurnId === null ? undefined : turnById.get(parentTurnId);
    const anchorKey = parentTurn === undefined ? '__root__' : parentTurn.turnId;
    const startMs = worker.startedAt ?? parentTurn?.startedAt ?? rootStartMs;
    const endMs =
      worker.state === 'running' || worker.state === 'requiresAction'
        ? null
        : (parentTurn?.endedAt ?? startMs);
    const durationLabel = formatShortDuration(startMs, endMs);
    pills.push({
      id: `worker:${worker.sessionId}`,
      label: worker.title || 'Worker',
      kind: 'worker',
      badge: 'Worker',
      status: workerStateToStatus(worker.state),
      startMs,
      endMs,
      lane: nextLaneFor(anchorKey),
      ...(durationLabel === undefined ? {} : { durationLabel }),
    });
  }

  for (const fork of forks) {
    const parentTurn = turnById.get(fork.sourceTurnId);
    const anchorKey = parentTurn === undefined ? '__root__' : parentTurn.turnId;
    const startMs = parentTurn?.endedAt ?? parentTurn?.startedAt ?? rootStartMs;
    pills.push({
      id: `fork:${fork.forkSessionId}`,
      label: fork.forkTitle || 'Fork',
      kind: 'fork',
      badge: 'Fork',
      status: 'neutral',
      startMs,
      endMs: startMs,
      lane: nextLaneFor(anchorKey),
    });
  }

  return pills;
};
