import type { FlowPillStatus } from '@ui/flow-timeline';
import { formatCompactTokens } from '../../../shared/sessions/session-helpers';
import type {
  ContextUsage,
  WorkerGraphBranch,
  WorkerGraphStatus,
  WorkerGraphStep,
  WorkerGraphTurnAnchor,
  WorkersGraphEvent,
} from '../../../shared/sessions/sessions.rpc';

export interface WorkersGraphState {
  readonly hasSnapshot: boolean;
  readonly turns: ReadonlyArray<WorkerGraphTurnAnchor>;
  readonly workers: ReadonlyArray<WorkerGraphBranch>;
}

export const emptyWorkersGraphState: WorkersGraphState = {
  hasSnapshot: false,
  turns: [],
  workers: [],
};

/** Pure fold of a `Session.workersGraph` stream event into `WorkersGraphState`. */
export const applyWorkersGraphEvent = (
  state: WorkersGraphState,
  event: WorkersGraphEvent,
): WorkersGraphState => {
  switch (event._tag) {
    case 'Snapshot':
      return {
        hasSnapshot: true,
        turns: event.turns,
        workers: event.workers,
      };
    case 'WorkerUpsert': {
      const idx = state.workers.findIndex((w) => w.sessionId === event.worker.sessionId);
      const workers =
        idx === -1
          ? [...state.workers, event.worker]
          : state.workers.map((w, i) => (i === idx ? event.worker : w));
      return { ...state, hasSnapshot: true, workers };
    }
    case 'StepUpsert': {
      const workers = state.workers.map((w) => {
        if (w.sessionId !== event.workerSessionId) return w;
        const stepIdx = w.steps.findIndex((s) => s.stepId === event.step.stepId);
        const steps =
          stepIdx === -1
            ? [...w.steps, event.step]
            : w.steps.map((s, i) => (i === stepIdx ? event.step : s));
        return { ...w, steps };
      });
      return { ...state, workers };
    }
    case 'WorkerRemoved':
      return {
        ...state,
        workers: state.workers.filter((w) => w.sessionId !== event.workerSessionId),
      };
  }
};

export type BranchJoinKind = 'rejoin' | 'capped' | 'open';

/** Determines whether a Worker branch rejoins the main trunk (`done`), terminates capped (`failed`/`cancelled`), or remains open (`running`/`requiresAction`). */
export const branchJoinKind = (status: WorkerGraphStatus): BranchJoinKind => {
  switch (status) {
    case 'done':
      return 'rejoin';
    case 'failed':
    case 'cancelled':
      return 'capped';
    case 'running':
    case 'requiresAction':
      return 'open';
  }
};

/** Maps a slim `WorkerGraphStep` to `@ui/flow-timeline`'s `FlowPillStatus`. */
export const workerStepToPillStatus = (step: WorkerGraphStep): FlowPillStatus => {
  if (step.hasPendingPermission) return 'warning';
  switch (step.status) {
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

export interface WorkerContextSummary {
  readonly label: string;
  readonly ratio: number | null;
}

/** Formats inline token count + `2px` Context hairline ratio for a Worker branch. */
export const formatWorkerContext = (usage: ContextUsage | undefined): WorkerContextSummary => {
  if (usage === undefined || usage._tag === 'unavailable' || usage._tag === 'waiting') {
    return { label: '', ratio: null };
  }
  if (usage._tag === 'reported') {
    const ratio = usage.capacity > 0 ? Math.min(1, usage.used / usage.capacity) : null;
    return {
      label: `${formatCompactTokens(usage.used)} / ${formatCompactTokens(usage.capacity)}`,
      ratio,
    };
  }
  if (usage._tag === 'historical' && usage.capacity !== undefined && usage.capacity > 0) {
    return {
      label: `${formatCompactTokens(usage.used)} / ${formatCompactTokens(usage.capacity)}`,
      ratio: Math.min(1, usage.used / usage.capacity),
    };
  }
  return { label: `${formatCompactTokens(usage.used)}`, ratio: null };
};

/** Muted-tint CSS token pairs (border/line + soft surface) cycled deterministically per Worker branch. */
export const WORKER_BRANCH_TINTS: ReadonlyArray<{
  readonly stroke: string;
  readonly surface: string;
}> = [
  {
    stroke: 'color-mix(in oklab, var(--primary) 55%, var(--border))',
    surface: 'color-mix(in oklab, var(--primary) 7%, transparent)',
  },
  {
    stroke: 'color-mix(in oklab, var(--attention) 55%, var(--border))',
    surface: 'color-mix(in oklab, var(--attention) 7%, transparent)',
  },
  {
    stroke: 'color-mix(in oklab, var(--foreground) 35%, var(--border))',
    surface: 'color-mix(in oklab, var(--muted) 45%, transparent)',
  },
  {
    stroke: 'color-mix(in oklab, var(--primary) 40%, var(--attention))',
    surface: 'color-mix(in oklab, var(--primary) 5%, transparent)',
  },
];

const DEFAULT_TINT = {
  stroke: 'color-mix(in oklab, var(--primary) 55%, var(--border))',
  surface: 'color-mix(in oklab, var(--primary) 7%, transparent)',
} as const;

export const workerBranchTint = (
  index: number,
): { readonly stroke: string; readonly surface: string } =>
  WORKER_BRANCH_TINTS[index % WORKER_BRANCH_TINTS.length] ?? DEFAULT_TINT;

const workerStatusRank = (status: WorkerGraphStatus): number => {
  switch (status) {
    case 'requiresAction':
      return 0;
    case 'running':
      return 1;
    case 'done':
    case 'failed':
    case 'cancelled':
      return 2;
  }
};

/** Sorts Worker branches stably so active ones (`requiresAction`, `running`) always appear first. */
export const sortWorkersActiveFirst = (
  workers: ReadonlyArray<WorkerGraphBranch>,
): ReadonlyArray<WorkerGraphBranch> =>
  workers.slice().sort((a, b) => workerStatusRank(a.status) - workerStatusRank(b.status));
