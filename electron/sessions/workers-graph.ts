import type { AgentId } from '../../src/shared/agents/agents.rpc';
import type { Timestamp } from '../../src/shared/projects/projects.rpc';
import type {
  ContextUsage,
  SessionId,
  SessionStatus,
  Step,
  StepId,
  TranscriptEvent,
  TurnId,
  TurnOutcome,
  WorkerGraphBranch,
  WorkerGraphStatus,
  WorkerGraphStep,
  WorkerGraphTurnAnchor,
} from '../../src/shared/sessions/sessions.rpc';
import { resolveWorkerParentTurnId } from '../../src/shared/sessions/worker-parent-turn';

/** Extracts the full `Step` (with streamed `StepDelta` output merged) from a Session's Transcript. */
export const extractFullStep = (
  events: ReadonlyArray<TranscriptEvent>,
  stepId: StepId,
): Step | undefined => {
  let step: Step | undefined;
  for (const event of events) {
    const item = event.item;
    if (item._tag === 'Step' && item.id === stepId) {
      step = item;
    } else if (item._tag === 'StepDelta' && item.id === stepId && step !== undefined) {
      step = {
        ...step,
        output: step.output + item.output,
        ...(item.truncated !== undefined ? { outputTruncated: item.truncated } : {}),
      };
    }
  }
  return step;
};

/** Projects a full `Step` into a slim `WorkerGraphStep` without heavy tool outputs or diffs. */
export const toSlimWorkerStep = (step: Step, hasPendingPermission = false): WorkerGraphStep => ({
  stepId: step.id,
  turnId: step.turnId,
  kind: step.kind,
  label: step.title,
  status: step.status,
  ...(step.startedAt !== undefined ? { startedAt: step.startedAt } : {}),
  ...(step.endedAt !== undefined ? { endedAt: step.endedAt } : {}),
  ...(hasPendingPermission ? { hasPendingPermission: true } : {}),
});

/** Extracts Turn anchors from a Parent Session's Transcript. */
export const buildWorkerGraphTurnAnchors = (
  events: ReadonlyArray<TranscriptEvent>,
): ReadonlyArray<WorkerGraphTurnAnchor> => {
  const anchors: Array<WorkerGraphTurnAnchor> = [];
  const byId = new Map<TurnId, number>();

  for (const event of events) {
    const item = event.item;
    if (item._tag === 'TurnStarted') {
      const idx = anchors.length;
      byId.set(item.turnId, idx);
      anchors.push({
        turnId: item.turnId,
        label: `Turn ${idx + 1}`,
        startedAt: event.at,
      });
    } else if (item._tag === 'Message' && item.role === 'user') {
      const idx = byId.get(item.turnId);
      if (idx !== undefined) {
        const text = item.parts
          .filter(
            (part): part is { readonly _tag: 'text'; readonly text: string } =>
              part._tag === 'text',
          )
          .map((part) => part.text.trim())
          .filter((part) => part.length > 0)
          .join(' ');
        if (text.length > 0) {
          const current = anchors[idx];
          if (current !== undefined) {
            anchors[idx] = {
              ...current,
              label: text.length > 48 ? `${text.slice(0, 47)}…` : text,
            };
          }
        }
      }
    } else if (item._tag === 'TurnEnded') {
      const idx = byId.get(item.turnId);
      if (idx !== undefined) {
        const current = anchors[idx];
        if (current !== undefined) {
          anchors[idx] = { ...current, endedAt: event.at };
        }
      }
    }
  }

  return anchors;
};

export interface BuildWorkerGraphBranchInput {
  readonly sessionId: SessionId;
  readonly parentSessionId: SessionId;
  readonly parentTurnId?: TurnId;
  readonly title: string;
  readonly agentId?: AgentId;
  readonly agentName?: string;
  readonly modelName?: string;
  readonly createdAt: Timestamp;
  readonly liveStatus: SessionStatus;
  readonly contextUsage?: ContextUsage;
  readonly nestedWorkerCount: number;
  readonly events: ReadonlyArray<TranscriptEvent>;
  readonly parentTurns: ReadonlyArray<WorkerGraphTurnAnchor>;
}

const deriveWorkerStatus = (
  liveStatus: SessionStatus,
  lastOutcome: TurnOutcome | undefined,
): WorkerGraphStatus => {
  if (liveStatus === 'blocked') return 'requiresAction';
  if (liveStatus === 'working') return 'running';
  if (liveStatus === 'error') return 'failed';
  if (lastOutcome?._tag === 'failed' || lastOutcome?._tag === 'refused') return 'failed';
  if (lastOutcome?._tag === 'cancelled') return 'cancelled';
  return 'done';
};

/** Builds one `WorkerGraphBranch` from a Worker's metadata, live status, and Transcript events. */
export const buildWorkerGraphBranch = (input: BuildWorkerGraphBranchInput): WorkerGraphBranch => {
  const stepsById = new Map<StepId, Step>();
  const stepOrder: Array<StepId> = [];
  const pendingPermissionSteps = new Set<StepId>();
  let startedAt: Timestamp | undefined;
  let endedAt: Timestamp | undefined;
  let lastOutcome: TurnOutcome | undefined;

  for (const event of input.events) {
    const item = event.item;
    if (item._tag === 'TurnStarted') {
      if (startedAt === undefined) startedAt = event.at;
    } else if (item._tag === 'TurnEnded') {
      endedAt = event.at;
      lastOutcome = item.outcome;
    } else if (item._tag === 'Step') {
      if (!stepsById.has(item.id)) stepOrder.push(item.id);
      stepsById.set(item.id, item);
    } else if (item._tag === 'PermissionRequest') {
      if (item.state._tag === 'pending') {
        pendingPermissionSteps.add(item.stepId);
      } else {
        pendingPermissionSteps.delete(item.stepId);
      }
    }
  }

  const steps: Array<WorkerGraphStep> = [];
  for (const id of stepOrder) {
    const step = stepsById.get(id);
    if (step !== undefined) {
      steps.push(toSlimWorkerStep(step, pendingPermissionSteps.has(id)));
    }
  }

  const resolvedParentTurnId = resolveWorkerParentTurnId(
    {
      ...(input.parentTurnId !== undefined ? { parentTurnId: input.parentTurnId } : {}),
      createdAt: input.createdAt,
    },
    input.parentTurns.map((t) => ({
      turnId: t.turnId,
      startedAt: t.startedAt,
      endedAt: t.endedAt ?? null,
    })),
  );

  const status = deriveWorkerStatus(input.liveStatus, lastOutcome);

  return {
    sessionId: input.sessionId,
    parentSessionId: input.parentSessionId,
    ...(resolvedParentTurnId !== null ? { parentTurnId: resolvedParentTurnId } : {}),
    title: input.title,
    ...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
    ...(input.agentName !== undefined ? { agentName: input.agentName } : {}),
    ...(input.modelName !== undefined ? { modelName: input.modelName } : {}),
    status,
    createdAt: input.createdAt,
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(status !== 'running' && status !== 'requiresAction' && endedAt !== undefined
      ? { endedAt }
      : {}),
    ...(input.contextUsage !== undefined ? { contextUsage: input.contextUsage } : {}),
    nestedWorkerCount: input.nestedWorkerCount,
    steps,
  };
};
