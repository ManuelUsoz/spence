import { describe, expect, it } from 'vitest';
import { resolveMetaReviewSettings } from './meta-review-settings';
import { DEFAULT_PULL_REQUEST_SETTINGS } from './settings.rpc';

describe('resolveMetaReviewSettings', () => {
  it('layers partial project overrides on top of global settings and inherits omitted fields', () => {
    const resolved = resolveMetaReviewSettings(
      {
        pullRequests: {
          ...DEFAULT_PULL_REQUEST_SETTINGS,
          metaReview: {
            enabled: true,
            autoRunOnOpen: false,
            agentId: 'claude',
            model: 'claude-sonnet-4-5',
            effort: 'medium',
            customInstructions: 'Global instructions',
          },
        },
      },
      {
        prMetaReview: {
          autoRunOnOpen: true,
          agentId: 'codex',
          effort: 'max',
        },
      },
    );

    expect(resolved).toEqual({
      enabled: true,
      autoRunOnOpen: true,
      agentId: 'codex',
      model: 'claude-sonnet-4-5',
      effort: 'max',
      customInstructions: 'Global instructions',
    });
  });

  it('allows project override to disable enabled or clear customInstructions with an empty string', () => {
    const resolved = resolveMetaReviewSettings(
      {
        pullRequests: {
          ...DEFAULT_PULL_REQUEST_SETTINGS,
          metaReview: {
            enabled: true,
            autoRunOnOpen: true,
            agentId: 'claude',
            model: 'lastUsed',
            customInstructions: 'Global instructions',
          },
        },
      },
      {
        prMetaReview: {
          enabled: false,
          customInstructions: '',
        },
      },
    );

    expect(resolved.enabled).toBe(false);
    expect(resolved.autoRunOnOpen).toBe(true);
    expect(resolved.customInstructions).toBe('');
  });

  it('falls back to globalSettings.pullRequests.draftingAgent when metaReview.agentId is unset', () => {
    const { metaReview: _omit, ...withoutMetaReview } = DEFAULT_PULL_REQUEST_SETTINGS;
    const resolved = resolveMetaReviewSettings(
      {
        pullRequests: {
          ...withoutMetaReview,
          draftingAgent: 'codex',
        },
      },
      undefined,
    );

    expect(resolved.agentId).toBe('codex');
  });
});
