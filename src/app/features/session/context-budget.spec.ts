import { describe, expect, it } from 'vitest';
import {
  clearContextNudgeDismissal,
  composerAttachmentBudget,
  contextNudgeState,
  dismissContextNudge,
  formatByteSize,
  formatTurnUsageDetail,
  formatTurnUsageSummary,
  isContextNudgeDismissed,
} from './context-budget';

describe('context-budget', () => {
  it('computes contextNudgeState only when reported usage meets threshold', () => {
    expect(contextNudgeState(undefined, 80)).toBeNull();
    expect(contextNudgeState({ _tag: 'unavailable' }, 80)).toBeNull();
    expect(contextNudgeState({ _tag: 'countOnly', used: 90_000 }, 80)).toBeNull();
    expect(
      contextNudgeState({ _tag: 'historical', used: 90_000, capacity: 100_000 }, 80),
    ).toBeNull();
    expect(contextNudgeState({ _tag: 'waiting' }, 80)).toBeNull();
    expect(contextNudgeState({ _tag: 'reported', used: 79_000, capacity: 100_000 }, 80)).toBeNull();
    expect(
      contextNudgeState({ _tag: 'reported', used: 80_000, capacity: 100_000 }, null),
    ).toBeNull();
    expect(contextNudgeState({ _tag: 'reported', used: 80_000, capacity: 100_000 }, 80)).toEqual({
      percent: 80,
      used: 80_000,
    });
    expect(contextNudgeState({ _tag: 'reported', used: 82_400, capacity: 100_000 }, 80)).toEqual({
      percent: 82,
      used: 82_400,
    });
  });

  it('persists nudge dismissal per session, agent context, model, and threshold and re-arms on change or clear', () => {
    globalThis.localStorage?.removeItem('spence:context-nudge-dismissals');
    const scope = {
      sessionId: 'sess-1',
      agentContextId: 'ctx-1',
      model: 'claude-sonnet',
      threshold: 80,
    };

    expect(isContextNudgeDismissed(scope)).toBe(false);

    dismissContextNudge(scope);
    expect(isContextNudgeDismissed(scope)).toBe(true);

    // Changing agent context, model, or threshold re-arms dismissal
    expect(isContextNudgeDismissed({ ...scope, agentContextId: 'ctx-2' })).toBe(false);
    expect(isContextNudgeDismissed({ ...scope, model: 'claude-opus' })).toBe(false);
    expect(isContextNudgeDismissed({ ...scope, threshold: 85 })).toBe(false);
    expect(isContextNudgeDismissed({ ...scope, sessionId: 'sess-2' })).toBe(false);

    // Clearing dismissal (e.g. fresh below-threshold report) re-arms for the same scope
    clearContextNudgeDismissal(scope.sessionId);
    expect(isContextNudgeDismissed(scope)).toBe(false);
  });

  it('formats byte sizes and composer attachment budgets with nearCap warning', () => {
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(2_048)).toBe('2.0 KB');
    expect(formatByteSize(2 * 1024 * 1024)).toBe('2.0 MB');

    expect(
      composerAttachmentBudget({
        imageCount: 0,
        maxImages: 4,
        imageBytes: 0,
        prCount: 0,
        maxPrs: 5,
        quoteCount: 0,
        maxQuotes: 10,
        quoteChars: 0,
        pasteCount: 0,
        maxPastes: 5,
        pasteChars: 0,
      }),
    ).toBeNull();

    expect(
      composerAttachmentBudget({
        imageCount: 1,
        maxImages: 4,
        imageBytes: 2048,
        prCount: 2,
        maxPrs: 5,
        quoteCount: 0,
        maxQuotes: 10,
        quoteChars: 0,
        pasteCount: 0,
        maxPastes: 5,
        pasteChars: 0,
      }),
    ).toEqual({
      label: '2/5 PRs · 1/4 img · ~2.0 KB',
      nearCap: false,
    });

    expect(
      composerAttachmentBudget({
        imageCount: 0,
        maxImages: 4,
        imageBytes: 0,
        prCount: 4,
        maxPrs: 5,
        quoteCount: 0,
        maxQuotes: 10,
        quoteChars: 0,
        pasteCount: 1,
        maxPastes: 5,
        pasteChars: 3000,
      }),
    ).toEqual({
      label: '4/5 PRs · 1/5 pastes · ~2.9 KB',
      nearCap: true,
    });
  });

  it('formats TurnUsage summary and detail lines', () => {
    const usage = {
      inputTokens: 1200,
      outputTokens: 300,
      cachedTokens: 400,
      thoughtTokens: 150,
      totalTokens: 1500,
      cost: { amount: 0.0045, currency: 'USD' },
    };

    expect(formatTurnUsageSummary(usage, 'en-US')).toBe('1.5k tok · $0.0045');
    expect(formatTurnUsageDetail(usage, 'en-US')).toBe(
      '1,200 in · 300 out · 400 cached · 150 thought · $0.0045',
    );
    expect(formatTurnUsageSummary(undefined, 'en-US')).toBeNull();
    expect(formatTurnUsageDetail(undefined, 'en-US')).toBeNull();
  });

  it('shows verified zeroes and independent partial TurnUsage fields', () => {
    const zeros = {
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      thoughtTokens: 0,
      totalTokens: 0,
      cost: { amount: 0, currency: 'USD' },
    };
    expect(formatTurnUsageSummary(zeros, 'en-US')).toBe('0 tok · $0.00');
    expect(formatTurnUsageDetail(zeros, 'en-US')).toBe(
      '0 in · 0 out · 0 cached · 0 thought · $0.00',
    );

    expect(formatTurnUsageSummary({ cachedTokens: 400 }, 'en-US')).toBe('400 cached');
    expect(formatTurnUsageDetail({ cachedTokens: 400 }, 'en-US')).toBe('400 cached');

    expect(formatTurnUsageSummary({ cost: { amount: 0.02, currency: 'USD' } }, 'en-US')).toBe(
      '$0.02',
    );
    expect(formatTurnUsageDetail({ cost: { amount: 0.02, currency: 'USD' } }, 'en-US')).toBe(
      '$0.02',
    );

    expect(formatTurnUsageSummary({ inputTokens: 500 }, 'en-US')).toBe('500 tok');
    expect(formatTurnUsageDetail({ inputTokens: 500 }, 'en-US')).toBe('500 in');

    expect(formatTurnUsageSummary({}, 'en-US')).toBeNull();
    expect(formatTurnUsageDetail({}, 'en-US')).toBeNull();
  });
});
