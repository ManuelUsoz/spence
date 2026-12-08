import { Schema } from 'effect';

/** Default percentage of Context usage at which the Composer nudges to Compact or hand off. */
export const DEFAULT_CONTEXT_NUDGE_THRESHOLD = 80;

/** Context usage percentage threshold (50–95) for showing the quiet nudge near the Composer; `null` disables it. */
export const ContextNudgeThreshold = Schema.NullOr(
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(50), Schema.isLessThanOrEqualTo(95)),
).annotate({ identifier: 'ContextNudgeThreshold' });
export type ContextNudgeThreshold = typeof ContextNudgeThreshold.Type;

/** What Spence does when a Session's fresh Context usage reaches the configured threshold. */
export const ContextPolicyAction = Schema.Literals([
  'off',
  'nudge',
  'autoCompact',
  'promptHandoff',
]).annotate({ identifier: 'ContextPolicyAction' });
export type ContextPolicyAction = typeof ContextPolicyAction.Type;

/** Policy for handling high Context usage: action plus percentage threshold (50–95). */
export const ContextPolicy = Schema.Struct({
  action: ContextPolicyAction,
  thresholdPercent: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(50),
    Schema.isLessThanOrEqualTo(95),
  ),
}).annotate({ identifier: 'ContextPolicy' });
export type ContextPolicy = typeof ContextPolicy.Type;

/** Default Context usage policy: show the quiet Composer nudge at 80%. */
export const DEFAULT_CONTEXT_POLICY: ContextPolicy = {
  action: 'nudge',
  thresholdPercent: DEFAULT_CONTEXT_NUDGE_THRESHOLD,
};

/** Resolves the effective Context policy from global Settings and an optional per-Project override. */
export const resolveContextPolicy = (
  settings: {
    readonly contextPolicy?: ContextPolicy | undefined;
    readonly contextNudgeThreshold?: ContextNudgeThreshold | undefined;
  },
  projectOverride?: ContextPolicy | undefined,
): ContextPolicy => {
  if (projectOverride !== undefined) return projectOverride;
  if (settings.contextPolicy !== undefined) return settings.contextPolicy;
  if (settings.contextNudgeThreshold === null) {
    return { action: 'off', thresholdPercent: DEFAULT_CONTEXT_NUDGE_THRESHOLD };
  }
  return {
    action: 'nudge',
    thresholdPercent: settings.contextNudgeThreshold ?? DEFAULT_CONTEXT_NUDGE_THRESHOLD,
  };
};
