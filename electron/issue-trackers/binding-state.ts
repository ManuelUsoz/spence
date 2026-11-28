import { Effect } from 'effect';
import type { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import type { TrackerScope } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import type { Project } from '../../src/shared/projects/projects.rpc';

export type BindingStatus =
  | 'unbound'
  | 'disconnected'
  | 'needs-reconnect'
  | 'scope-missing'
  | 'available'
  | 'tracker-unavailable'
  | 'offline'
  | 'rate-limited';
export const bindingState = Effect.fnUntraced(function* (
  project: Project,
  auth: Effect.Effect<void, IssueTrackerError>,
  scopes: Effect.Effect<ReadonlyArray<TrackerScope>, IssueTrackerError>,
) {
  const binding = project.settings.issueTracker;
  const state = (status: BindingStatus, detail?: string) => ({
    projectId: project.id,
    status,
    ...(binding === undefined ? {} : { kind: binding.kind }),
    ...(detail === undefined ? {} : { detail }),
  });
  if (binding === undefined) return state('unbound');
  const authError = yield* auth.pipe(
    Effect.match({ onFailure: (error) => error, onSuccess: () => null }),
  );
  if (authError !== null)
    return state(
      authError.reason === 'TokenExpired' ? 'needs-reconnect' : 'disconnected',
      authError.detail,
    );
  const discovered = yield* scopes.pipe(
    Effect.match({ onFailure: (error) => ({ error }), onSuccess: (value) => ({ value }) }),
  );
  if ('error' in discovered) {
    if (discovered.error.reason === 'NetworkUnavailable')
      return state('offline', discovered.error.detail);
    if (discovered.error.reason === 'RateLimited')
      return {
        ...state('rate-limited', discovered.error.detail),
        ...(discovered.error.resetAt === undefined ? {} : { resetAt: discovered.error.resetAt }),
      };
    if (discovered.error.reason === 'TokenExpired')
      return state('needs-reconnect', discovered.error.detail);
    if (discovered.error.reason === 'NotAuthenticated')
      return state('disconnected', discovered.error.detail);
    if (discovered.error.reason === 'NotFound')
      return state('scope-missing', discovered.error.detail);
    return state('tracker-unavailable', discovered.error.detail);
  }
  return state(
    discovered.value.some((scope) => scope.opaque === binding.scope.opaque)
      ? 'available'
      : 'scope-missing',
  );
});
