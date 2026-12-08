import { stepTarget, type TurnWork } from './thread';

/** Milliseconds without any progress event before surfacing a quiet stall hint. */
export const STALL_SILENCE_MS = 45_000;

/** Consecutive identical failing `execute` steps required to surface a loop hint. */
export const LOOP_FAIL_REPEAT_COUNT = 3;

export type StallHint =
  | {
      readonly kind: 'loop';
      readonly command: string;
      readonly repeatCount: number;
      readonly fingerprint: string;
    }
  | {
      readonly kind: 'silent';
      readonly silentMs: number;
      readonly activeStepTitle?: string;
      readonly fingerprint: string;
    };

const normalizeCommand = (value: string): string => value.trim().replace(/\s+/g, ' ');

/**
 * Inspects a running Turn's work to detect either a repeated failing command loop
 * or prolonged silence without output. Returns `null` when the Turn has ended or
 * is waiting on a Permission request.
 */
export const detectTurnStall = (
  work: TurnWork,
  now: number,
  hasPendingPermission: boolean,
): StallHint | null => {
  if (work.endedAt !== null || hasPendingPermission) return null;

  // 1. Loop detection: consecutive trailing failed `execute` steps with the same command.
  const executeSteps = work.steps.filter((step) => step.kind === 'execute');
  const lastExec = executeSteps.at(-1);
  if (lastExec !== undefined && lastExec.status === 'failed') {
    const command = normalizeCommand(lastExec.input ?? lastExec.title);
    if (command.length > 0) {
      let repeatCount = 0;
      for (let i = executeSteps.length - 1; i >= 0; i--) {
        const step = executeSteps[i];
        if (step === undefined || step.status !== 'failed') break;
        if (normalizeCommand(step.input ?? step.title) !== command) break;
        repeatCount++;
      }
      if (repeatCount >= LOOP_FAIL_REPEAT_COUNT) {
        return {
          kind: 'loop',
          command,
          repeatCount,
          fingerprint: `loop:${command}:${repeatCount}`,
        };
      }
    }
  }

  // 2. Silence detection: no progress events for at least STALL_SILENCE_MS.
  const silentMs = Math.max(0, now - work.lastActivityAt);
  if (silentMs >= STALL_SILENCE_MS) {
    const activeStep = work.steps.at(-1);
    const activeStepTitle =
      activeStep !== undefined &&
      (activeStep.status === 'running' || activeStep.status === 'pending')
        ? stepTarget(activeStep)
        : undefined;
    return {
      kind: 'silent',
      silentMs,
      ...(activeStepTitle === undefined ? {} : { activeStepTitle }),
      fingerprint: `silent:${work.lastActivityAt}`,
    };
  }

  return null;
};
