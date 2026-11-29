import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { IssueTrackerError } from './issue-tracker-error';
import { ProjectId, TrackerBinding } from '../projects/projects.rpc';
import { IssueKey } from './issue-key';

export const IssueSummary = Schema.Struct({
  key: IssueKey,
  title: Schema.String,
  type: Schema.String,
  state: Schema.String,
  isClosed: Schema.Boolean,
  assignedToMe: Schema.Boolean,
  labels: Schema.Array(Schema.String),
  assignees: Schema.Array(Schema.String),
  author: Schema.String,
  updatedAt: Schema.String,
  commentCount: Schema.Number,
  url: Schema.String,
});
export type IssueSummary = typeof IssueSummary.Type;
export const IssueDetail = Schema.Struct({
  ...IssueSummary.fields,
  body: Schema.String,
  createdAt: Schema.optionalKey(Schema.String),
  milestone: Schema.optionalKey(Schema.NullOr(Schema.String)),
  milestoneNumber: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  comments: Schema.Array(
    Schema.Struct({ body: Schema.String, author: Schema.String, createdAt: Schema.String }),
  ),
  linked: Schema.Array(Schema.Never),
});
export type IssueDetail = typeof IssueDetail.Type;

export const TrackerAccountState = Schema.Struct({
  status: Schema.Literals(['connected', 'disconnected']),
  secretStorageAvailable: Schema.Boolean,
});
export type TrackerAccountState = typeof TrackerAccountState.Type;
export const TrackerScope = Schema.Struct({ opaque: Schema.String, label: Schema.String });
export type TrackerScope = typeof TrackerScope.Type;
export const TrackerProject = Schema.Struct({
  kind: Schema.Literals(['github-issues', 'azure-boards']),
  canonicalPath: Schema.String,
});
export type TrackerProject = typeof TrackerProject.Type;
export const ProjectIssuesState = Schema.Struct({
  projectId: ProjectId,
  status: Schema.Literals([
    'unbound',
    'disconnected',
    'needs-reconnect',
    'scope-missing',
    'available',
    'tracker-unavailable',
    'offline',
    'rate-limited',
  ]),
  detail: Schema.optionalKey(Schema.String),
  resetAt: Schema.optionalKey(Schema.Number),
  cachedAt: Schema.optionalKey(Schema.Number),
  kind: Schema.optionalKey(Schema.Literals(['github-issues', 'azure-boards'])),
});
export type ProjectIssuesState = typeof ProjectIssuesState.Type;
export const IssueTrackersRpcs = RpcGroup.make(
  Rpc.make('IssueTrackers.listIssues', {
    payload: {
      projectId: ProjectId,
      background: Schema.optionalKey(Schema.Boolean),
      cacheOnly: Schema.optionalKey(Schema.Boolean),
      query: Schema.optionalKey(Schema.String),
      page: Schema.optionalKey(Schema.Number),
      state: Schema.optionalKey(Schema.Literals(['open', 'closed', 'all'])),
      assignedOnly: Schema.optionalKey(Schema.Boolean),
      reconcile: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(IssueSummary),
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.getIssue', {
    payload: {
      projectId: ProjectId,
      key: IssueKey,
      cacheOnly: Schema.optionalKey(Schema.Boolean),
      requireInScope: Schema.optionalKey(Schema.Boolean),
    },
    success: IssueDetail,
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.lookupByKey', {
    payload: { projectId: ProjectId, key: IssueKey },
    success: IssueDetail,
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.changes', {
    payload: { projectId: ProjectId },
    stream: true,
    success: ProjectIssuesState,
  }),
  Rpc.make('IssueTrackers.getAccount', { success: TrackerAccountState, error: IssueTrackerError }),
  Rpc.make('IssueTrackers.connectAzure', {
    payload: { token: Schema.String, persistMode: Schema.Literals(['secure', 'session-only']) },
    success: Schema.Void,
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.verifyAzure', { success: Schema.Void, error: IssueTrackerError }),
  Rpc.make('IssueTrackers.disconnectAzure', { success: Schema.Void, error: IssueTrackerError }),
  Rpc.make('IssueTrackers.discoverScopes', {
    payload: { kind: Schema.Literals(['github-issues', 'azure-boards']), path: Schema.String },
    success: Schema.Array(TrackerScope),
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.suggestBinding', {
    payload: { projectId: ProjectId },
    success: Schema.NullOr(TrackerProject),
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.discoverProjects', {
    payload: {
      kind: Schema.Literals(['github-issues', 'azure-boards']),
      organization: Schema.String,
    },
    success: Schema.Array(TrackerProject),
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.getBindingImpact', {
    payload: { projectId: ProjectId },
    success: Schema.Struct({ drafts: Schema.Number, attachments: Schema.Number }),
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.setBinding', {
    payload: { projectId: ProjectId, binding: TrackerBinding },
    success: Schema.Void,
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.clearBinding', {
    payload: { projectId: ProjectId },
    success: Schema.Void,
    error: IssueTrackerError,
  }),
);
