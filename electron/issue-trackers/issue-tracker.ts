import { Effect } from 'effect';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import type { TransportRequest, TransportResponse } from './transport';

export interface IssueTracker {
  readonly verify: () => Effect.Effect<void, IssueTrackerError>;
}
export interface IssueTrackerRegistry {
  readonly parseRemoteUrl: (
    url: string,
  ) => { readonly kind: 'github-issues' | 'azure-boards'; readonly canonicalPath: string } | null;
  readonly github: IssueTracker & {
    readonly discoverProjects: () => Effect.Effect<
      ReadonlyArray<{ readonly kind: 'github-issues'; readonly canonicalPath: string }>,
      IssueTrackerError
    >;
    readonly checkIssues: (path: string) => Effect.Effect<void, IssueTrackerError>;
    readonly discoverScopes: (
      path: string,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly opaque: string; readonly label: string }>,
      IssueTrackerError
    >;
  };
  readonly azure: IssueTracker & {
    readonly discoverProjects: (
      org: string,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly kind: 'azure-boards'; readonly canonicalPath: string }>,
      IssueTrackerError
    >;
    readonly discoverScopes: (
      path: string,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly opaque: string; readonly label: string }>,
      IssueTrackerError
    >;
  };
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
          : response.status === 410 && issues
            ? 'TrackerUnavailable'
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

const fromPromise = <A>(run: () => Promise<A>): Effect.Effect<A, IssueTrackerError> =>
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
  const githubPages = async (url: string, issues: boolean): Promise<unknown[]> => {
    const result: unknown[] = [];
    for (let page = 1; ; page++) {
      const response = await execute({ kind: 'github', url: `${url}&page=${page}`, method: 'GET' });
      await checkStatus(response, issues);
      const data: unknown = JSON.parse(response.body);
      if (!Array.isArray(data))
        return Promise.reject(
          new IssueTrackerError({ reason: 'TrackerError', detail: 'Invalid tracker response.' }),
        );
      result.push(...data);
      if (data.length < 100) return result;
    }
  };
  const azurePages = async (url: string): Promise<unknown[]> => {
    const result: unknown[] = [];
    const seen = new Set<string>();
    let continuation: string | undefined;
    do {
      const response = await execute({
        kind: 'azure-devops',
        url:
          continuation === undefined
            ? url
            : `${url}&continuationToken=${encodeURIComponent(continuation)}`,
        method: 'GET',
      });
      await checkStatus(response, false);
      const data: unknown = JSON.parse(response.body);
      if (
        typeof data !== 'object' ||
        data === null ||
        !('value' in data) ||
        !Array.isArray(data.value)
      )
        return Promise.reject(
          new IssueTrackerError({ reason: 'TrackerError', detail: 'Invalid tracker response.' }),
        );
      result.push(...data.value);
      continuation = response.headers?.['x-ms-continuationtoken'];
      if (continuation !== undefined && seen.has(continuation))
        return Promise.reject(
          new IssueTrackerError({ reason: 'TrackerError', detail: 'Repeated continuation token.' }),
        );
      if (continuation !== undefined) seen.add(continuation);
    } while (continuation !== undefined && continuation !== '');
    return result;
  };
  return {
    parseRemoteUrl: (raw) => {
      const normalized = raw.replace(/^git@([^:]+):/, 'ssh://git@$1/');
      try {
        const url = new URL(normalized);
        const parts = url.pathname
          .replace(/\.git\/?$/, '')
          .split('/')
          .filter(Boolean)
          .map(decodeURIComponent);
        if (url.hostname.toLowerCase() === 'github.com' && parts.length === 2)
          return { kind: 'github-issues', canonicalPath: parts.join('/') };
        if (
          url.hostname.toLowerCase() === 'dev.azure.com' &&
          parts.length === 4 &&
          parts[2] === '_git'
        )
          return { kind: 'azure-boards', canonicalPath: parts.slice(0, 2).join('/') };
        const legacy = /^([^.]+)\.visualstudio\.com$/i.exec(url.hostname);
        if (legacy?.[1] !== undefined && parts.length === 3 && parts[1] === '_git')
          return { kind: 'azure-boards', canonicalPath: `${legacy[1]}/${parts[0]}` };
      } catch {
        /* Invalid remotes do not suggest a tracker. */
      }
      return null;
    },
    github: {
      verify: () => fromPromise(registry.github.verify),
      discoverProjects: () =>
        fromPromise(async () => {
          const data = await githubPages('https://api.github.com/user/repos?per_page=100', false);
          return data
            .filter(
              (item): item is { full_name: string } =>
                typeof item === 'object' &&
                item !== null &&
                'full_name' in item &&
                typeof item.full_name === 'string',
            )
            .map((item) => ({ kind: 'github-issues' as const, canonicalPath: item.full_name }));
        }),
      checkIssues: (path) => fromPromise(() => registry.github.checkIssues(path)),
      discoverScopes: (path) =>
        fromPromise(async () => {
          const parts = path.split('/');
          if (parts.length !== 2 || parts.some((part) => !part || part === '.' || part === '..'))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid GitHub repository path.',
              }),
            );
          const base = `https://api.github.com/repos/${parts.map(encodeURIComponent).join('/')}`;
          const labelData = await githubPages(`${base}/labels?per_page=100`, true);
          const milestoneData = await githubPages(
            `${base}/milestones?state=all&per_page=100`,
            true,
          );
          return [
            { opaque: 'all', label: 'Entire project' },
            ...labelData
              .filter(
                (entry): entry is { name: string } =>
                  typeof entry === 'object' &&
                  entry !== null &&
                  'name' in entry &&
                  typeof entry.name === 'string',
              )
              .map((entry) => ({ opaque: `label:${entry.name}`, label: `Label: ${entry.name}` })),
            ...milestoneData
              .filter(
                (entry): entry is { number: number; title: string } =>
                  typeof entry === 'object' &&
                  entry !== null &&
                  'number' in entry &&
                  'title' in entry &&
                  typeof entry.number === 'number' &&
                  typeof entry.title === 'string',
              )
              .map((entry) => ({
                opaque: `milestone:${entry.number}`,
                label: `Milestone: ${entry.title}`,
              })),
          ];
        }),
    },
    azure: {
      verify: () => fromPromise(registry.azure.verify),
      discoverProjects: (org) =>
        fromPromise(async () => {
          if (!org || org.includes('/') || org === '.' || org === '..')
            return Promise.reject(
              new IssueTrackerError({ reason: 'TrackerError', detail: 'Invalid organization.' }),
            );
          const data = await azurePages(
            `https://dev.azure.com/${encodeURIComponent(org)}/_apis/projects?api-version=7.1`,
          );
          return data
            .filter(
              (item): item is { name: string } =>
                typeof item === 'object' &&
                item !== null &&
                'name' in item &&
                typeof item.name === 'string',
            )
            .map((item) => ({
              kind: 'azure-boards' as const,
              canonicalPath: `${org}/${item.name}`,
            }));
        }),
      discoverScopes: (path) =>
        fromPromise(async () => {
          const parts = path.split('/');
          if (parts.length !== 2 || parts.some((part) => !part || part === '.' || part === '..'))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid Azure project path.',
              }),
            );
          const base = `https://dev.azure.com/${parts.map(encodeURIComponent).join('/')}/_apis`;
          const get = async (suffix: string): Promise<unknown> => {
            const response = await execute({
              kind: 'azure-devops',
              url: `${base}/${suffix}`,
              method: 'GET',
            });
            await checkStatus(response, false);
            return JSON.parse(response.body);
          };
          const [areas, queries, tags] = await Promise.all([
            get('wit/classificationnodes/areas?$depth=20&api-version=7.1'),
            azurePages(`${base}/wit/queries?$depth=20&api-version=7.1`),
            azurePages(`${base}/wit/tags?api-version=7.1`),
          ]);
          const result = [{ opaque: 'all', label: 'Entire project' }];
          const visit = (value: unknown, kind: 'area' | 'query') => {
            if (typeof value !== 'object' || value === null) return;
            if (kind === 'area' && 'path' in value && typeof value.path === 'string') {
              const path = value.path.replace(/^\\/, '').replace(/\\Area(?=\\|$)/i, '');
              result.push({ opaque: `area:${path}`, label: `Area Path: ${path}` });
            }
            if (
              kind === 'query' &&
              'id' in value &&
              typeof value.id === 'string' &&
              'name' in value &&
              typeof value.name === 'string' &&
              (!('isFolder' in value) || value.isFolder !== true)
            )
              result.push({ opaque: `query:${value.id}`, label: `Saved query: ${value.name}` });
            if ('children' in value && Array.isArray(value.children))
              for (const child of value.children) visit(child, kind);
            if ('value' in value && Array.isArray(value.value))
              for (const child of value.value) visit(child, kind);
          };
          visit(areas, 'area');
          for (const query of queries) visit(query, 'query');
          for (const tag of tags)
            if (
              typeof tag === 'object' &&
              tag !== null &&
              'name' in tag &&
              typeof tag.name === 'string'
            )
              result.push({ opaque: `tag:${tag.name}`, label: `Tag: ${tag.name}` });
          return result;
        }),
    },
  };
};
