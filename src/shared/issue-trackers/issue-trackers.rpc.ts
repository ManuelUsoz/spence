import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { IssueTrackerError } from './issue-tracker-error';
import { ProjectId, TrackerBinding } from '../projects/projects.rpc';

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
  ]),
  detail: Schema.optionalKey(Schema.String),
});
export type ProjectIssuesState = typeof ProjectIssuesState.Type;
export const IssueTrackersRpcs = RpcGroup.make(
  Rpc.make('IssueTrackers.changes', { stream: true, success: ProjectIssuesState }),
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
