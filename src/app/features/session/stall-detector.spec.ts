import { describe, expect, it } from 'vitest';
import { StepId, TurnId, type Step } from '../../../shared/sessions/sessions.rpc';
import { detectTurnStall, LOOP_FAIL_REPEAT_COUNT, STALL_SILENCE_MS } from './stall-detector';
import type { TurnWork } from './thread';

const makeStep = (overrides: Partial<Step> = {}): Step => ({
  _tag: 'Step',
  id: StepId.make('step-1'),
  turnId: TurnId.make('turn-1'),
  title: 'npm test',
  kind: 'execute',
  status: 'failed',
  files: [],
  diffs: [],
  output: '',
  ...overrides,
});

const makeWork = (overrides: Partial<TurnWork> = {}): TurnWork => ({
  startedAt: 1_000,
  endedAt: null,
  lastActivityAt: 1_000,
  steps: [],
  thought: '',
  thoughtMs: 0,
  thinkingSince: null,
  activity: 'starting',
  plan: null,
  ...overrides,
});

describe('detectTurnStall', () => {
  it('returns null when the Turn has ended', () => {
    const work = makeWork({ endedAt: 2_000, lastActivityAt: 1_000 });
    expect(detectTurnStall(work, 1_000 + STALL_SILENCE_MS + 10_000, false)).toBeNull();
  });

  it('returns null while waiting on a pending Permission request', () => {
    const work = makeWork({ lastActivityAt: 1_000 });
    expect(detectTurnStall(work, 1_000 + STALL_SILENCE_MS + 10_000, true)).toBeNull();
  });

  it('returns null when silence is below STALL_SILENCE_MS', () => {
    const work = makeWork({ lastActivityAt: 10_000 });
    expect(detectTurnStall(work, 10_000 + STALL_SILENCE_MS - 1, false)).toBeNull();
  });

  it('detects silence once STALL_SILENCE_MS has elapsed without activity', () => {
    const runningStep = makeStep({
      id: StepId.make('s-run'),
      status: 'running',
      title: 'npm run build',
    });
    const work = makeWork({ lastActivityAt: 10_000, steps: [runningStep] });
    const hint = detectTurnStall(work, 10_000 + STALL_SILENCE_MS, false);
    expect(hint).toEqual({
      kind: 'silent',
      silentMs: STALL_SILENCE_MS,
      activeStepTitle: 'npm run build',
      fingerprint: 'silent:10000',
    });
  });

  it('detects a loop when the same execute command fails 3+ times in a row', () => {
    const steps = Array.from({ length: LOOP_FAIL_REPEAT_COUNT }, (_, idx) =>
      makeStep({
        id: StepId.make(`s-${idx}`),
        title: 'npm test',
        input: 'npm   test  ',
        status: 'failed',
      }),
    );
    const work = makeWork({ lastActivityAt: 50_000, steps });
    const hint = detectTurnStall(work, 51_000, false);
    expect(hint).toEqual({
      kind: 'loop',
      command: 'npm test',
      repeatCount: LOOP_FAIL_REPEAT_COUNT,
      fingerprint: `loop:npm test:${LOOP_FAIL_REPEAT_COUNT}`,
    });
  });

  it('does not trigger a loop when a different command or passing run intervenes', () => {
    const steps = [
      makeStep({ id: StepId.make('s-1'), input: 'npm test', status: 'failed' }),
      makeStep({ id: StepId.make('s-2'), input: 'npm test', status: 'done' }),
      makeStep({ id: StepId.make('s-3'), input: 'npm test', status: 'failed' }),
      makeStep({ id: StepId.make('s-4'), input: 'npm test', status: 'failed' }),
    ];
    const work = makeWork({ lastActivityAt: 50_000, steps });
    expect(detectTurnStall(work, 51_000, false)).toBeNull();
  });
});
