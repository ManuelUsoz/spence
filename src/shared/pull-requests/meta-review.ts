import { Schema } from 'effect';
import { AgentId, Effort } from '../agents/agents.rpc';
import { Timestamp } from '../projects/projects.rpc';

/** Overall risk assessment for a Pull request Meta-review. */
export const MetaReviewRiskLevel = Schema.Literals(['low', 'medium', 'high']).annotate({
  identifier: 'MetaReviewRiskLevel',
});
export type MetaReviewRiskLevel = typeof MetaReviewRiskLevel.Type;

/** Severity level of an individual Meta-review finding. */
export const MetaReviewFindingSeverity = Schema.Literals([
  'critical',
  'warning',
  'suggestion',
  'note',
]).annotate({
  identifier: 'MetaReviewFindingSeverity',
});
export type MetaReviewFindingSeverity = typeof MetaReviewFindingSeverity.Type;

/** Engineering category of an individual Meta-review finding. */
export const MetaReviewFindingCategory = Schema.Literals([
  'correctness',
  'performance',
  'security',
  'maintainability',
  'testing',
]).annotate({
  identifier: 'MetaReviewFindingCategory',
});
export type MetaReviewFindingCategory = typeof MetaReviewFindingCategory.Type;

/** Lifecycle status of a Meta-review finding across incremental re-reviews. */
export const MetaReviewFindingStatus = Schema.Literals([
  'new',
  'still-open',
  'resolved',
]).annotate({
  identifier: 'MetaReviewFindingStatus',
});
export type MetaReviewFindingStatus = typeof MetaReviewFindingStatus.Type;

/** Optional diff line range anchor for a Meta-review finding. */
export const MetaReviewFindingAnchor = Schema.Struct({
  side: Schema.Literals(['LEFT', 'RIGHT']),
  startLine: Schema.Int,
  endLine: Schema.Int,
}).annotate({ identifier: 'MetaReviewFindingAnchor' });
export type MetaReviewFindingAnchor = typeof MetaReviewFindingAnchor.Type;

/** One structured finding produced by a local Pull request Meta-review. */
export const MetaReviewFinding = Schema.Struct({
  id: Schema.String,
  severity: MetaReviewFindingSeverity,
  category: MetaReviewFindingCategory,
  status: MetaReviewFindingStatus,
  title: Schema.String,
  explanation: Schema.String,
  suggestedAction: Schema.optionalKey(Schema.String),
  anchor: Schema.optionalKey(MetaReviewFindingAnchor),
}).annotate({ identifier: 'MetaReviewFinding' });
export type MetaReviewFinding = typeof MetaReviewFinding.Type;

/** AI-refined triage priority for a changed file. */
export const MetaReviewFilePriority = Schema.Literals([
  'needs-review',
  'safe-to-skim',
]).annotate({
  identifier: 'MetaReviewFilePriority',
});
export type MetaReviewFilePriority = typeof MetaReviewFilePriority.Type;

/** Per-file Meta-review brief, priority, and findings. */
export const MetaReviewFile = Schema.Struct({
  path: Schema.String,
  priority: MetaReviewFilePriority,
  brief: Schema.String,
  skippedReason: Schema.optionalKey(Schema.Literals(['too-large'])),
  findings: Schema.Array(MetaReviewFinding),
}).annotate({ identifier: 'MetaReviewFile' });
export type MetaReviewFile = typeof MetaReviewFile.Type;

/** Executive summary and verification checklist for a Pull request Meta-review. */
export const MetaReviewSummary = Schema.Struct({
  overview: Schema.String,
  riskLevel: MetaReviewRiskLevel,
  verificationChecklist: Schema.Array(Schema.String),
  sinceLastReview: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'MetaReviewSummary' });
export type MetaReviewSummary = typeof MetaReviewSummary.Type;

/** Persisted local Meta-review record for a specific Pull request head commit. */
export const MetaReviewRecord = Schema.Struct({
  headSha: Schema.String,
  previousHeadSha: Schema.optionalKey(Schema.String),
  generatedAt: Timestamp,
  agentId: AgentId,
  model: Schema.String,
  effort: Schema.optionalKey(Effort),
  summary: MetaReviewSummary,
  files: Schema.Array(MetaReviewFile),
}).annotate({ identifier: 'MetaReviewRecord' });
export type MetaReviewRecord = typeof MetaReviewRecord.Type;

/** Lookup result returning the Meta-review for the requested `headSha` and the latest cached record for the PR. */
export const MetaReviewLookupResult = Schema.Struct({
  current: Schema.NullOr(MetaReviewRecord),
  latest: Schema.NullOr(MetaReviewRecord),
}).annotate({ identifier: 'MetaReviewLookupResult' });
export type MetaReviewLookupResult = typeof MetaReviewLookupResult.Type;
