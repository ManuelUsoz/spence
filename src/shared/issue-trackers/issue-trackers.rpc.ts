import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { IssueTrackerError } from './issue-tracker-error';

export const TrackerAccountState = Schema.Struct({
  status: Schema.Literals(['connected', 'disconnected']),
  secretStorageAvailable: Schema.Boolean,
});
export type TrackerAccountState = typeof TrackerAccountState.Type;
export const IssueTrackersRpcs = RpcGroup.make(
  Rpc.make('IssueTrackers.getAccount', { success: TrackerAccountState, error: IssueTrackerError }),
  Rpc.make('IssueTrackers.connectAzure', {
    payload: { token: Schema.String, persistMode: Schema.Literals(['secure', 'session-only']) },
    success: Schema.Void,
    error: IssueTrackerError,
  }),
  Rpc.make('IssueTrackers.verifyAzure', { success: Schema.Void, error: IssueTrackerError }),
  Rpc.make('IssueTrackers.disconnectAzure', { success: Schema.Void, error: IssueTrackerError }),
);
