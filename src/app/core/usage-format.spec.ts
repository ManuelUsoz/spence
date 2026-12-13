import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONTEXT_NUDGE_THRESHOLD,
  DEFAULT_CONTEXT_POLICY,
  resolveContextPolicy,
} from '../../shared/settings/settings.rpc';

describe('usage-format and resolveContextPolicy', () => {
  it('resolves context policy with project override and legacy fallback', () => {
    expect(resolveContextPolicy({})).toEqual(DEFAULT_CONTEXT_POLICY);
    expect(resolveContextPolicy({ contextNudgeThreshold: null })).toEqual({
      action: 'off',
      thresholdPercent: DEFAULT_CONTEXT_NUDGE_THRESHOLD,
    });
    expect(resolveContextPolicy({ contextNudgeThreshold: 75 })).toEqual({
      action: 'nudge',
      thresholdPercent: 75,
    });
    expect(
      resolveContextPolicy(
        { contextPolicy: { action: 'autoCompact', thresholdPercent: 85 } },
        { action: 'promptHandoff', thresholdPercent: 90 },
      ),
    ).toEqual({ action: 'promptHandoff', thresholdPercent: 90 });
  });
});
