import type { FlowPillKind, FlowPillStatus, FlowTimelinePill } from '@ui/flow-timeline';
import type {
  ForkTarget,
  PermissionRequest,
  PermissionRequestId,
  SessionId,
  SessionStreamItem,
  Step,
  StepId,
  StepKind,
  StepStatus,
  ThoughtId,
  TranscriptEvent,
  TurnId,
  WorkerInfo,
} from '../../../shared/sessions/sessions.rpc';

const GROUPABLE_KINDS: ReadonlySet<StepKind> = new Set(['read', 'search', 'fetch']);

export interface TurnFlowThought {
  readonly id: ThoughtId;
  readonly turnId: TurnId;
  readonly text: string;
  readonly startedAt: number;
  readonly endedAt: number;
}

export interface TurnFlowState {
  readonly steps: ReadonlyArray<Step>;
  readonly stepFallbackAt: ReadonlyMap<StepId, number>;
  readonly thoughts: ReadonlyArray<TurnFlowThought>;
  readonly permissions: ReadonlyArray<PermissionRequest>;
  readonly workers: ReadonlyArray<WorkerInfo>;
  readonly forks: ReadonlyArray<ForkTarget>;
}

export const emptyTurnFlowState: TurnFlowState = {
  steps: [],
  stepFallbackAt: new Map(),
  thoughts: [],
  permissions: [],
  workers: [],
  forks: [],
};

export interface TurnFlowPillEntry {
  readonly kind: 'step' | 'group' | 'thought' | 'worker' | 'fork';
  readonly pill: FlowTimelinePill;
  readonly stepId?: StepId;
  readonly groupId?: string;
  readonly permissionId?: PermissionRequestId;
  readonly workerSessionId?: SessionId;
}

export interface BuiltTurnFlow {
  readonly pills: ReadonlyArray<TurnFlowPillEntry>;
  readonly stepsById: ReadonlyMap<StepId, Step>;
}

const stepKindToPillKind = (kind: StepKind): FlowPillKind => {
  switch (kind) {
    case 'read':
    case 'search':
    case 'fetch':
      return 'read';
    case 'edit':
    case 'delete':
    case 'move':
      return 'write';
    case 'execute':
      return 'exec';
    case 'other':
      return 'tool';
  }
};

const stepStatusToPill = (status: StepStatus): FlowPillStatus => {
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

const workerStateToPill = (state: WorkerInfo['state']): FlowPillStatus => {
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

const truncateLabel = (text: string, max = 32): string => {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
};

const applyTranscript = (state: TurnFlowState, event: TranscriptEvent): TurnFlowState => {
  const item = event.item;
  switch (item._tag) {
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
        permissions.push(item);
      } else {
        permissions[idx] = item;
      }
      return { ...state, permissions };
    }

    case 'TurnStarted':
    case 'TurnEnded':
    case 'Message':
    case 'MessageDelta':
    case 'Plan':
    case 'Compaction':
    case 'HandoffBoundary':
    case 'ContextCleared':
    case 'Notice':
      return state;
  }
};

export const applyTurnFlowEvent = (
  state: TurnFlowState,
  item: SessionStreamItem,
): TurnFlowState => {
  switch (item._tag) {
    case 'Transcript':
      return applyTranscript(state, item.event);
    case 'Live':
      return {
        ...state,
        workers: item.state.workers ?? state.workers,
        forks: item.state.forks ?? state.forks,
      };
    case 'TranscriptReset':
      return { ...emptyTurnFlowState, workers: state.workers, forks: state.forks };
  }
};

interface RawTimelineNode {
  readonly kind: 'step' | 'thought' | 'worker' | 'fork';
  readonly startMs: number;
  readonly endMs: number | null;
  readonly step?: Step;
  readonly thought?: TurnFlowThought;
  readonly worker?: WorkerInfo;
  readonly fork?: ForkTarget;
}

const formatGroupLabel = (steps: ReadonlyArray<Step>): string => {
  const kinds = new Set(steps.map((s) => s.kind));
  if (kinds.size === 1) {
    const only = steps[0]?.kind;
    if (only === 'read') return 'Reads';
    if (only === 'search') return 'Searches';
    if (only === 'fetch') return 'Fetches';
  }
  return 'Reads & searches';
};

export const buildTurnFlowPills = (
  state: TurnFlowState,
  turnId: TurnId,
  options: {
    readonly nowMs: number;
    readonly expandedGroupIds: ReadonlySet<string>;
    readonly selectedStepId?: StepId | null;
  },
): BuiltTurnFlow => {
  const steps = state.steps.filter((s) => s.turnId === turnId);
  const stepsById = new Map<StepId, Step>(steps.map((s) => [s.id, s]));
  const thoughts = state.thoughts.filter((t) => t.turnId === turnId);
  const workers = state.workers.filter((w) => w.turnId === turnId);
  const forks = state.forks.filter((f) => f.sourceTurnId === turnId);

  const pendingPermissionByStep = new Map<StepId, PermissionRequest>();
  for (const perm of state.permissions) {
    if (perm.turnId === turnId && perm.state._tag === 'pending') {
      pendingPermissionByStep.set(perm.stepId, perm);
    }
  }

  const rawNodes: Array<RawTimelineNode> = [];
  for (const step of steps) {
    const fallbackAt = state.stepFallbackAt.get(step.id) ?? options.nowMs;
    const startMs = step.startedAt ?? fallbackAt;
    const isRunning = step.status === 'running' || step.status === 'pending';
    const endMs = isRunning ? null : (step.endedAt ?? startMs);
    rawNodes.push({ kind: 'step', startMs, endMs, step });
  }
  for (const thought of thoughts) {
    rawNodes.push({
      kind: 'thought',
      startMs: thought.startedAt,
      endMs: thought.endedAt,
      thought,
    });
  }
  for (const worker of workers) {
    const startMs = worker.startedAt ?? options.nowMs;
    const endMs = worker.state === 'running' || worker.state === 'requiresAction' ? null : startMs;
    rawNodes.push({ kind: 'worker', startMs, endMs, worker });
  }
  const latestNodeEnd = rawNodes.reduce<number>(
    (max, n) => Math.max(max, n.endMs ?? n.startMs),
    options.nowMs,
  );
  for (const fork of forks) {
    rawNodes.push({ kind: 'fork', startMs: latestNodeEnd, endMs: latestNodeEnd, fork });
  }

  rawNodes.sort((a, b) => a.startMs - b.startMs);

  // Collapse 2+ consecutive groupable (read/search/fetch) Steps unless auto-expanded or user-expanded.
  const entries: Array<TurnFlowPillEntry> = [];
  const makeStepEntry = (step: Step, startMs: number, endMs: number | null): TurnFlowPillEntry => {
    const pendingPerm = pendingPermissionByStep.get(step.id);
    const status: FlowPillStatus =
      pendingPerm !== undefined ? 'warning' : stepStatusToPill(step.status);
    return {
      kind: 'step',
      stepId: step.id,
      ...(pendingPerm === undefined ? {} : { permissionId: pendingPerm.id }),
      pill: {
        id: step.id,
        label: truncateLabel(step.title || step.kind),
        kind: stepKindToPillKind(step.kind),
        status,
        startMs,
        endMs,
        selected: options.selectedStepId === step.id,
        ...(pendingPerm === undefined ? {} : { gateId: pendingPerm.id, gateLabel: 'Permission' }),
      },
    };
  };

  let i = 0;
  while (i < rawNodes.length) {
    const node = rawNodes[i];
    if (node === undefined) break;

    if (node.kind === 'step' && node.step !== undefined && GROUPABLE_KINDS.has(node.step.kind)) {
      const run: Array<{ step: Step; startMs: number; endMs: number | null }> = [];
      while (i < rawNodes.length) {
        const cur = rawNodes[i];
        if (
          cur !== undefined &&
          cur.kind === 'step' &&
          cur.step !== undefined &&
          GROUPABLE_KINDS.has(cur.step.kind)
        ) {
          run.push({ step: cur.step, startMs: cur.startMs, endMs: cur.endMs });
          i += 1;
        } else {
          break;
        }
      }

      const firstStep = run[0];
      if (run.length >= 2 && firstStep !== undefined) {
        const groupId = `group:${firstStep.step.id}`;
        const shouldAutoExpand = run.some(
          ({ step }) =>
            step.status === 'running' ||
            step.status === 'pending' ||
            step.status === 'failed' ||
            pendingPermissionByStep.has(step.id),
        );
        if (shouldAutoExpand || options.expandedGroupIds.has(groupId)) {
          for (const item of run) {
            entries.push(makeStepEntry(item.step, item.startMs, item.endMs));
          }
        } else {
          const startMs = firstStep.startMs;
          const endMs = run.reduce<number>(
            (max, item) => Math.max(max, item.endMs ?? options.nowMs),
            startMs,
          );
          entries.push({
            kind: 'group',
            groupId,
            pill: {
              id: groupId,
              label: formatGroupLabel(run.map((r) => r.step)),
              kind: 'read',
              badge: String(run.length),
              status: 'done',
              startMs,
              endMs,
            },
          });
        }
      } else if (firstStep !== undefined) {
        entries.push(makeStepEntry(firstStep.step, firstStep.startMs, firstStep.endMs));
      }
      continue;
    }

    if (node.kind === 'step' && node.step !== undefined) {
      entries.push(makeStepEntry(node.step, node.startMs, node.endMs));
    } else if (node.kind === 'thought' && node.thought !== undefined) {
      entries.push({
        kind: 'thought',
        pill: {
          id: `thought:${node.thought.id}`,
          label: truncateLabel(node.thought.text || 'Thought'),
          kind: 'thought',
          badge: 'Thought',
          status: 'neutral',
          startMs: node.startMs,
          endMs: node.endMs,
        },
      });
    } else if (node.kind === 'worker' && node.worker !== undefined) {
      entries.push({
        kind: 'worker',
        workerSessionId: node.worker.sessionId,
        pill: {
          id: `worker:${node.worker.sessionId}`,
          label: truncateLabel(node.worker.title || 'Worker'),
          kind: 'worker',
          badge: 'Worker',
          status: workerStateToPill(node.worker.state),
          startMs: node.startMs,
          endMs: node.endMs,
        },
      });
    } else if (node.kind === 'fork' && node.fork !== undefined) {
      entries.push({
        kind: 'fork',
        pill: {
          id: `fork:${node.fork.forkSessionId}`,
          label: truncateLabel(node.fork.forkTitle || 'Fork'),
          kind: 'fork',
          badge: 'Fork',
          status: 'neutral',
          startMs: node.startMs,
          endMs: node.endMs,
        },
      });
    }
    i += 1;
  }

  // Assign parallel lanes for timestamp-overlapping items (greedy interval coloring).
  const laneEndMs: Array<number> = [];
  const lanedEntries: Array<TurnFlowPillEntry> = entries.map((entry) => {
    const start = entry.pill.startMs;
    const end = entry.pill.endMs ?? options.nowMs;
    let assignedLane = laneEndMs.findIndex((laneEnd) => laneEnd <= start);
    if (assignedLane === -1) {
      assignedLane = laneEndMs.length;
      laneEndMs.push(end);
    } else {
      laneEndMs[assignedLane] = Math.max(laneEndMs[assignedLane] ?? 0, end);
    }
    return {
      ...entry,
      pill: { ...entry.pill, lane: assignedLane },
    };
  });

  return { pills: lanedEntries, stepsById };
};
