import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { Timestamp } from '../projects/projects.rpc';
import { MessagePart, SessionError, SessionId, TurnId } from './sessions.rpc';

export const CheckpointId = Schema.String.pipe(Schema.brand('CheckpointId')).annotate({
  identifier: 'CheckpointId',
});
export type CheckpointId = typeof CheckpointId.Type;

export const RewindCheckpointKind = Schema.Literals(['git', 'files']).annotate({
  identifier: 'RewindCheckpointKind',
});
export type RewindCheckpointKind = typeof RewindCheckpointKind.Type;

export const RewindCheckpointSummary = Schema.Struct({
  id: CheckpointId,
  turnId: TurnId,
  boundary: Schema.Literals(['beforeTurn']),
  createdAt: Timestamp,
  kind: RewindCheckpointKind,
  headSha: Schema.optionalKey(Schema.String),
  branch: Schema.optionalKey(Schema.String),
  available: Schema.Boolean,
}).annotate({ identifier: 'RewindCheckpointSummary' });
export type RewindCheckpointSummary = typeof RewindCheckpointSummary.Type;

export const RewindFileEffect = Schema.Literals(['Restore', 'Remove', 'Recreate']).annotate({
  identifier: 'RewindFileEffect',
});
export type RewindFileEffect = typeof RewindFileEffect.Type;

export const PlannedRewindFile = Schema.Struct({
  path: Schema.String,
  effect: RewindFileEffect,
}).annotate({ identifier: 'PlannedRewindFile' });
export type PlannedRewindFile = typeof PlannedRewindFile.Type;

export const PlannedRewindCommit = Schema.Struct({
  sha: Schema.String,
  shortSha: Schema.String,
  subject: Schema.String,
}).annotate({ identifier: 'PlannedRewindCommit' });
export type PlannedRewindCommit = typeof PlannedRewindCommit.Type;

export const RewindBranchChange = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
}).annotate({ identifier: 'RewindBranchChange' });
export type RewindBranchChange = typeof RewindBranchChange.Type;

export const PrepareRewindRejection = Schema.Literals([
  'Busy',
  'SharedSessionBusy',
  'NoCheckpoint',
  'CheckpointUnavailable',
  'IntegrationInProgress',
  'BranchCheckedOutElsewhere',
  'Unsupported',
]).annotate({ identifier: 'PrepareRewindRejection' });
export type PrepareRewindRejection = typeof PrepareRewindRejection.Type;

export const PrepareRewindResult = Schema.Union([
  Schema.TaggedStruct('Ready', {
    checkpointId: CheckpointId,
    turnId: TurnId,
    token: Schema.String,
    turnsRemoved: Schema.Number,
    files: Schema.Array(PlannedRewindFile),
    commits: Schema.Array(PlannedRewindCommit),
    branchChange: Schema.optionalKey(RewindBranchChange),
    sharedSessionTitles: Schema.Array(Schema.String),
    targetMessageParts: Schema.Array(MessagePart),
  }),
  Schema.TaggedStruct('Rejected', {
    reason: PrepareRewindRejection,
    detail: Schema.String,
  }),
]).annotate({ identifier: 'PrepareRewindResult' });
export type PrepareRewindResult = typeof PrepareRewindResult.Type;

export const RewindRejection = Schema.Literals([
  'Busy',
  'SharedSessionBusy',
  'NoCheckpoint',
  'CheckpointUnavailable',
  'IntegrationInProgress',
  'BranchCheckedOutElsewhere',
  'Stale',
  'Unsupported',
]).annotate({ identifier: 'RewindRejection' });
export type RewindRejection = typeof RewindRejection.Type;

export const RewindResult = Schema.Union([
  Schema.TaggedStruct('Rewound', {
    turnsRemoved: Schema.Number,
    filesRestored: Schema.Number,
    commitsRewound: Schema.Number,
    targetMessageParts: Schema.Array(MessagePart),
  }),
  Schema.TaggedStruct('Rejected', {
    reason: RewindRejection,
    detail: Schema.String,
  }),
  Schema.TaggedStruct('Failed', {
    detail: Schema.String,
  }),
]).annotate({ identifier: 'RewindResult' });
export type RewindResult = typeof RewindResult.Type;

export const SessionRewindRpcs = RpcGroup.make(
  /** Lists saved Rewind checkpoints for a Session, ordered chronologically. */
  Rpc.make('Session.listCheckpoints', {
    payload: { sessionId: SessionId },
    success: Schema.Array(RewindCheckpointSummary),
    error: SessionError,
  }),
  /** Computes what rewinding to `turnId` would affect, returning a fingerprint token for confirmation. */
  Rpc.make('Session.prepareRewind', {
    payload: { sessionId: SessionId, turnId: TurnId },
    success: PrepareRewindResult,
    error: SessionError,
  }),
  /** Executes a confirmed Session rewind; refused with `Stale` if the Worktree or Transcript changed. */
  Rpc.make('Session.rewind', {
    payload: { sessionId: SessionId, turnId: TurnId, token: Schema.String },
    success: RewindResult,
    error: SessionError,
  }),
);
