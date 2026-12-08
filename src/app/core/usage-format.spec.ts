import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONTEXT_NUDGE_THRESHOLD,
  DEFAULT_CONTEXT_POLICY,
  resolveContextPolicy,
} from '../../shared/settings/settings.rpc';
import {
  formatCompactTokenCount,
  formatUsageCosts,
  formatUsageDuration,
  formatUsageRollupTokensAndCost,
} from './usage-format';

describe('usage-format and resolveContextPolicy', () => {
  it('formats compact token counts', () => {
    expect(formatCompactTokenCount(420, 'en-US')).toBe('420');
    expect(formatCompactTokenCount(12_500, 'en-US')).toBe('12.5k');
    expect(formatCompactTokenCount(1_250_000, 'en-US')).toBe('1.25M');
  });

  it('formats durations across seconds, minutes, and hours', () => {
    expect(formatUsageDuration(0)).toBe('0s');
    expect(formatUsageDuration(14_200)).toBe('14s');
    expect(formatUsageDuration(95_000)).toBe('1m 35s');
    expect(formatUsageDuration(3_720_000)).toBe('1h 2m');
  });

  it('formats multi-currency costs and rollups', () => {
    expect(formatUsageCosts([], 'en-US')).toBeNull();
    expect(formatUsageCosts([{ currency: 'USD', amount: 0.125 }], 'en-US')).toBe('$0.125');
    expect(
      formatUsageRollupTokensAndCost(
        {
          turns: 3,
          durationMs: 25_000,
          inputTokens: 1_000,
          outputTokens: 500,
          cachedTokens: 0,
          thoughtTokens: 0,
          totalTokens: 1_500,
          costs: [{ currency: 'USD', amount: 0.05 }],
        },
        'en-US',
      ),
    ).toBe('1.5k tok · $0.05');
  });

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
