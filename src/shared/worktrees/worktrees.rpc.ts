import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { GitUnavailableReason } from '../source-control/source-control.rpc';
import { PullRequestNumber } from '../pull-requests/pull-requests.rpc';
import { ProjectId } from '../projects/projects.rpc';
import { SessionId, SessionStatus, SessionTitle } from '../sessions/sessions.rpc';

/** One Git Worktree of the Session's repository. */
export const WorktreeEntry = Schema.Struct({
  path: Schema.String,
  folderName: Schema.String,
  /** `null` while HEAD is detached. */
  branch: Schema.NullOr(Schema.String),
  detached: Schema.Boolean,
  isPrimary: Schema.Boolean,
  /** The Worktree the Session works in. */
  isCurrent: Schema.Boolean,
  /** Git still lists it but its folder is gone. */
  missing: Schema.Boolean,
  locked: Schema.Boolean,
}).annotate({ identifier: 'WorktreeEntry' });
export type WorktreeEntry = typeof WorktreeEntry.Type;

const Unavailable = Schema.TaggedStruct('Unavailable', {
  reason: GitUnavailableReason,
  detail: Schema.String,
});

export const WorktreeSession = Schema.Struct({
  id: SessionId,
  title: SessionTitle,
  projectId: Schema.optionalKey(ProjectId),
  status: SessionStatus,
  running: Schema.Boolean,
  workerAncestors: Schema.optionalKey(Schema.Array(SessionId)),
}).annotate({ identifier: 'WorktreeSession' });
export type WorktreeSession = typeof WorktreeSession.Type;

const { isCurrent: _isCurrent, ...registeredWorktreeFields } = WorktreeEntry.fields;

export const WorktreeStatus = Schema.Struct({
  dirty: Schema.Boolean,
  upstream: Schema.NullOr(Schema.Struct({ ahead: Schema.Int, behind: Schema.Int })),
}).annotate({ identifier: 'WorktreeStatus' });
export type WorktreeStatus = typeof WorktreeStatus.Type;

export const ProjectWorktreeEntry = Schema.Struct({
  ...registeredWorktreeFields,
  status: Schema.NullOr(WorktreeStatus),
  createdFromBranch: Schema.NullOr(Schema.String),
  sessions: Schema.Array(WorktreeSession),
}).annotate({ identifier: 'ProjectWorktreeEntry' });
export type ProjectWorktreeEntry = typeof ProjectWorktreeEntry.Type;

export const ProjectWorktreesResult = Schema.Union([
  Schema.TaggedStruct('Available', { entries: Schema.Array(ProjectWorktreeEntry) }),
  Unavailable,
]).annotate({ identifier: 'ProjectWorktreesResult' });
export type ProjectWorktreesResult = typeof ProjectWorktreesResult.Type;

export const WorktreesResult = Schema.Union([
  /** Primary Worktree first. */
  Schema.TaggedStruct('Available', {
    entries: Schema.Array(WorktreeEntry),
    /** The Session has not run a Turn yet, so it can still move into a new Worktree. */
    canSelect: Schema.Boolean,
    /** Auto-detected or project-configured setup command to run in a new Worktree, or `null` if none. */
    setupCommand: Schema.optionalKey(Schema.NullOr(Schema.String)),
    hasProjectFiles: Schema.optionalKey(Schema.Boolean),
  }),
  Unavailable,
]).annotate({ identifier: 'WorktreesResult' });
export type WorktreesResult = typeof WorktreesResult.Type;

export const PrepareDraftResult = Schema.Union([
  /** The Worktree exists and the draft Session now works in it (its Agent restarts there). */
  Schema.TaggedStruct('Prepared', { entry: WorktreeEntry }),
  /**
   * Nothing was changed, except `StartFailed`: then the Worktree exists but the draft could not be moved into it.
   * `Busy`: the Session already ran a Turn.
   */
  Schema.TaggedStruct('Rejected', {
    reason: Schema.Literals([
      'InvalidBranch',
      'BranchExists',
      'DestinationExists',
      'UnknownBase',
      'PullRequestRefUnavailable',
      'Busy',
      'StartFailed',
    ]),
    detail: Schema.String,
  }),
  Unavailable,
]).annotate({ identifier: 'PrepareDraftResult' });
export type PrepareDraftResult = typeof PrepareDraftResult.Type;

export const WorktreePrepStepId = Schema.Literals([
  'createWorktree',
  'copyProjectFiles',
  'setupProject',
  'startSession',
]).annotate({ identifier: 'WorktreePrepStepId' });
export type WorktreePrepStepId = typeof WorktreePrepStepId.Type;

export const WorktreePrepStepStatus = Schema.Literals([
  'pending',
  'running',
  'done',
  'skipped',
  'failed',
]).annotate({ identifier: 'WorktreePrepStepStatus' });
export type WorktreePrepStepStatus = typeof WorktreePrepStepStatus.Type;

export const WorktreePrepStep = Schema.Struct({
  id: WorktreePrepStepId,
  title: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  status: WorktreePrepStepStatus,
  output: Schema.optionalKey(Schema.String),
}).annotate({ identifier: 'WorktreePrepStep' });
export type WorktreePrepStep = typeof WorktreePrepStep.Type;

export const WorktreeSetupRecovery = Schema.Literals(['retrySetup', 'skipSetup']).annotate({
  identifier: 'WorktreeSetupRecovery',
});
export type WorktreeSetupRecovery = typeof WorktreeSetupRecovery.Type;

export const WorktreePrepResult = Schema.Union([
  PrepareDraftResult,
  Schema.TaggedStruct('CopyFailed', { detail: Schema.String }),
  Schema.TaggedStruct('SetupFailed', { detail: Schema.String }),
]).annotate({ identifier: 'WorktreePrepResult' });
export type WorktreePrepResult = typeof WorktreePrepResult.Type;

export const WorktreePrepEvent = Schema.Union([
  Schema.TaggedStruct('Step', { step: WorktreePrepStep }),
  Schema.TaggedStruct('Done', { result: WorktreePrepResult }),
]).annotate({ identifier: 'WorktreePrepEvent' });
export type WorktreePrepEvent = typeof WorktreePrepEvent.Type;

export class WorktreesError extends Schema.TaggedError<WorktreesError>()('WorktreesError', {
  reason: Schema.Literals([
    'SessionNotFound',
    'ProjectNotFound',
    'CheckoutUnavailable',
    'OpenFolderFailed',
    'PruneFailed',
    'RemovalFailed',
  ]),
  detail: Schema.String,
}) {}

const RemovalRefusal = Schema.TaggedStruct('Refused', {
  reason: Schema.Literals(['Primary', 'Locked', 'Missing', 'Active', 'Stale', 'Unavailable']),
  detail: Schema.String,
  sessions: Schema.Array(WorktreeSession),
});

const RemovalReview = Schema.TaggedStruct('Review', {
  path: Schema.String,
  branch: Schema.NullOr(Schema.String),
  changes: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      kind: Schema.Literals(['staged', 'unstaged', 'untracked', 'ignored']),
    }),
  ),
  sessions: Schema.Array(WorktreeSession),
  deleteInto: Schema.NullOr(Schema.String),
  revision: Schema.String,
});

export const WorktreeRemovalReview = Schema.Union([RemovalReview, RemovalRefusal]).annotate({
  identifier: 'WorktreeRemovalReview',
});
export type WorktreeRemovalReview = typeof WorktreeRemovalReview.Type;
export const WorktreeRemovalResult = Schema.Union([
  Schema.TaggedStruct('Removed', {
    branch: Schema.Literals(['kept', 'deleted']),
    branchWarning: Schema.optionalKey(Schema.String),
  }),
  RemovalRefusal,
]).annotate({ identifier: 'WorktreeRemovalResult' });
export type WorktreeRemovalResult = typeof WorktreeRemovalResult.Type;

const RemovalCheckout = { projectId: ProjectId, path: Schema.String };

const BySession = { sessionId: SessionId };

/** Optional Pull request head ref to fetch lazily before creating a draft Worktree. */
export const PullRequestWorktreeRef = Schema.Struct({
  remoteName: Schema.String,
  number: PullRequestNumber,
}).annotate({ identifier: 'PullRequestWorktreeRef' });
export type PullRequestWorktreeRef = typeof PullRequestWorktreeRef.Type;

export const WorktreesRpcs = RpcGroup.make(
  Rpc.make('Worktrees.reviewRemoval', {
    payload: RemovalCheckout,
    success: WorktreeRemovalReview,
    error: WorktreesError,
  }),
  Rpc.make('Worktrees.remove', {
    payload: { ...RemovalCheckout, revision: Schema.String, deleteBranch: Schema.Boolean },
    success: WorktreeRemovalResult,
    error: WorktreesError,
  }),
  Rpc.make('Worktrees.listProject', {
    payload: { projectId: ProjectId },
    success: ProjectWorktreesResult,
    error: WorktreesError,
  }),
  /** Removes stale Git registrations for this Project. */
  Rpc.make('Worktrees.prune', {
    payload: { projectId: ProjectId },
    success: Schema.Void,
    error: WorktreesError,
  }),
  /** Check the saved Session folder even after Git has forgotten the registration. */
  Rpc.make('Worktrees.bindingMissing', {
    payload: BySession,
    success: Schema.Boolean,
    error: WorktreesError,
  }),
  Rpc.make('Worktrees.openFolder', {
    payload: { projectId: ProjectId, path: Schema.String },
    success: Schema.Void,
    error: WorktreesError,
  }),
  /** The Worktrees of the Session's repository, and which one the Session works in. */
  Rpc.make('Worktrees.list', {
    payload: BySession,
    success: WorktreesResult,
    error: WorktreesError,
  }),
  /**
   * Creates a Worktree on a new branch started from `base` (default: the Session's HEAD) and moves the unsent draft
   * Session into it. Called when the first Message is sent.
   */
  Rpc.make('Worktrees.prepareDraft', {
    payload: {
      ...BySession,
      branch: Schema.String,
      base: Schema.optionalKey(Schema.String),
      prRef: Schema.optionalKey(PullRequestWorktreeRef),
    },
    success: PrepareDraftResult,
    error: WorktreesError,
  }),
  /**
   * Streams worktree creation, project setup command execution, and Session start steps for a draft Session.
   */
  Rpc.make('Worktrees.prepareDraftStream', {
    payload: {
      ...BySession,
      branch: Schema.String,
      base: Schema.optionalKey(Schema.String),
      setupCommand: Schema.optionalKey(Schema.NullOr(Schema.String)),
      copyProjectFiles: Schema.optionalKey(Schema.Boolean),
      recovery: Schema.optionalKey(WorktreeSetupRecovery),
      prRef: Schema.optionalKey(PullRequestWorktreeRef),
    },
    success: WorktreePrepEvent,
    error: WorktreesError,
    stream: true,
  }),
);
