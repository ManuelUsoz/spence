import type { TurnId } from './sessions.rpc';

export interface TurnTimeSpan {
  readonly turnId: TurnId;
  readonly startedAt: number;
  readonly endedAt: number | null;
}

export interface WorkerParentTurnInput {
  readonly parentTurnId?: TurnId;
  readonly createdAt?: number;
}

/**
 * Resolves the parent Turn a Worker belongs to:
 * 1. Explicit `parentTurnId` persisted at Worker spawn time.
 * 2. Fallback for legacy Workers: the Turn whose `[startedAt, endedAt]` interval contains `createdAt`.
 * 3. `null` (Session root) when no Turn matches.
 */
export const resolveWorkerParentTurnId = (
  worker: WorkerParentTurnInput,
  turns: ReadonlyArray<TurnTimeSpan>,
): TurnId | null => {
  if (worker.parentTurnId !== undefined) return worker.parentTurnId;
  const createdAt = worker.createdAt;
  if (createdAt === undefined) return null;
  for (const turn of turns) {
    const end = turn.endedAt ?? Number.POSITIVE_INFINITY;
    if (createdAt >= turn.startedAt && createdAt <= end) {
      return turn.turnId;
    }
  }
  return null;
};
