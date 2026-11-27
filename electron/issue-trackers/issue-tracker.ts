import { Effect } from 'effect';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import type { TransportRequest, TransportResponse } from './transport';

export interface IssueTracker {
  readonly verify: () => Effect.Effect<void, IssueTrackerError>;
}
export interface IssueTrackerRegistry {
  readonly github: IssueTracker & {
    readonly checkIssues: (path: string) => Effect.Effect<void, IssueTrackerError>;
  };
  readonly azure: IssueTracker;
}
type Execute = (request: TransportRequest) => Promise<TransportResponse>;
const checkStatus = (response: TransportResponse, issues: boolean): Promise<void> => {
  if (response.status >= 200 && response.status < 300) return Promise.resolve();
  const reason =
    response.status === 401
      ? 'TokenExpired'
      : response.status === 403
        ? 'Forbidden'
        : response.status === 404
          ? 'NotFound'
          : response.status === 429
            ? 'RateLimited'
            : response.status >= 500
              ? 'TrackerUnavailable'
              : 'TrackerError';
  const detail =
    reason === 'Forbidden' && issues
      ? 'Grant Issues: read to the GitHub token.'
      : `Issue tracker returned HTTP ${response.status}.`;
  return Promise.reject(new IssueTrackerError({ reason, detail }));
};
const makePromiseRegistry = (execute: Execute) => ({
  github: {
    verify: async () =>
      checkStatus(
        await execute({ kind: 'github', url: 'https://api.github.com/user', method: 'GET' }),
        false,
      ),
    checkIssues: async (path: string) => {
      const parts = path.split('/');
      if (parts.length !== 2 || parts.some((part) => !part || part === '.' || part === '..'))
        return Promise.reject(
          new IssueTrackerError({
            reason: 'TrackerError',
            detail: 'Invalid GitHub repository path.',
          }),
        );
      const url = `https://api.github.com/repos/${parts.map(encodeURIComponent).join('/')}/issues?per_page=1`;
      return checkStatus(await execute({ kind: 'github', url, method: 'GET' }), true);
    },
  },
  azure: {
    verify: async () => {
      const response = await execute({
        kind: 'azure-devops',
        url: 'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1',
        method: 'GET',
      });
      if (response.status === 203)
        return Promise.reject(
          new IssueTrackerError({
            reason: 'NotAuthenticated',
            detail: 'Azure DevOps requires a valid personal access token.',
          }),
        );
      await checkStatus(response, false);
      let profile: unknown;
      try {
        profile = JSON.parse(response.body);
      } catch {
        return Promise.reject(
          new IssueTrackerError({
            reason: 'TrackerError',
            detail: 'Azure DevOps returned an invalid profile.',
          }),
        );
      }
      if (
        typeof profile !== 'object' ||
        profile === null ||
        !('id' in profile) ||
        typeof profile.id !== 'string' ||
        profile.id.length === 0
      )
        return Promise.reject(
          new IssueTrackerError({
            reason: 'NotAuthenticated',
            detail: 'Azure DevOps did not return an authenticated profile.',
          }),
        );
    },
  },
});

const fromPromise = (run: () => Promise<void>): Effect.Effect<void, IssueTrackerError> =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      error instanceof IssueTrackerError
        ? error
        : new IssueTrackerError({
            reason: 'TrackerError',
            detail: 'Issue tracker operation failed.',
          }),
  });

export const makeIssueTrackerRegistry = (execute: Execute): IssueTrackerRegistry => {
  const registry = makePromiseRegistry(execute);
  return {
    github: {
      verify: () => fromPromise(registry.github.verify),
      checkIssues: (path) => fromPromise(() => registry.github.checkIssues(path)),
    },
    azure: { verify: () => fromPromise(registry.azure.verify) },
  };
};
