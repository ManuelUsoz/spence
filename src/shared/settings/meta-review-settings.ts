import type { ProjectSettings } from '../projects/projects.rpc';
import {
  DEFAULT_META_REVIEW_SETTINGS,
  type AgentDefault,
  type EffortDefault,
  type ModelDefault,
  type Settings,
} from './settings.rpc';

/** Fully resolved Pull request Meta-review settings for a Project (global defaults + Project overrides). */
export interface ResolvedMetaReviewSettings {
  readonly enabled: boolean;
  readonly autoRunOnOpen: boolean;
  readonly agentId: AgentDefault;
  readonly model: ModelDefault;
  readonly effort: EffortDefault | undefined;
  readonly customInstructions: string | undefined;
}

/**
 * Resolves effective Pull request Meta-review settings by layering any Project override on top of global
 * `Settings.pullRequests.metaReview`, falling back to `DEFAULT_META_REVIEW_SETTINGS`.
 */
export function resolveMetaReviewSettings(
  globalSettings: Pick<Settings, 'pullRequests'> | undefined,
  projectSettings?: ProjectSettings | undefined,
): ResolvedMetaReviewSettings {
  const globalMeta = globalSettings?.pullRequests?.metaReview;
  const override = projectSettings?.prMetaReview;

  return {
    enabled: override?.enabled ?? globalMeta?.enabled ?? DEFAULT_META_REVIEW_SETTINGS.enabled,
    autoRunOnOpen:
      override?.autoRunOnOpen ??
      globalMeta?.autoRunOnOpen ??
      DEFAULT_META_REVIEW_SETTINGS.autoRunOnOpen,
    agentId:
      override?.agentId ??
      globalMeta?.agentId ??
      globalSettings?.pullRequests?.draftingAgent ??
      DEFAULT_META_REVIEW_SETTINGS.agentId,
    model: override?.model ?? globalMeta?.model ?? DEFAULT_META_REVIEW_SETTINGS.model,
    effort: override?.effort ?? globalMeta?.effort ?? DEFAULT_META_REVIEW_SETTINGS.effort,
    customInstructions:
      override?.customInstructions ??
      globalMeta?.customInstructions ??
      DEFAULT_META_REVIEW_SETTINGS.customInstructions,
  };
}
