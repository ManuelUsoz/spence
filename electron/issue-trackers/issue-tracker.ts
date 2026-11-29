import { Clock, Effect } from 'effect';
import TurndownService from 'turndown';
import { IssueKey } from '../../src/shared/issue-trackers/issue-key';
import type { IssueDetail, IssueSummary } from '../../src/shared/issue-trackers/issue-trackers.rpc';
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
    readonly searchIssues: (
      path: string,
      scope: string,
      query: string,
      page: number,
      state?: 'open' | 'closed' | 'all',
      assignedOnly?: boolean,
    ) => Effect.Effect<ReadonlyArray<IssueSummary>, IssueTrackerError>;
    readonly pollIssues: (
      path: string,
      scope: string,
      etag?: string,
      page?: number,
      background?: boolean,
      state?: 'open' | 'closed' | 'all',
      assignedOnly?: boolean,
    ) => Effect.Effect<
      | { readonly unchanged: true; readonly etag: string }
      | {
          readonly unchanged: false;
          readonly etag: string;
          readonly issues: ReadonlyArray<IssueSummary>;
        },
      IssueTrackerError
    >;
    readonly listIssues: (
      path: string,
      scope: string,
    ) => Effect.Effect<ReadonlyArray<IssueSummary>, IssueTrackerError>;
    readonly getIssue: (path: string, key: string) => Effect.Effect<IssueDetail, IssueTrackerError>;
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
    readonly listKeys: (
      path: string,
      scope: string,
    ) => Effect.Effect<ReadonlyArray<string>, IssueTrackerError>;
    readonly listIssues: (
      path: string,
      scope: string,
      changedAfter?: string,
      query?: string,
      page?: number,
      background?: boolean,
      state?: 'open' | 'closed' | 'all',
      assignedOnly?: boolean,
    ) => Effect.Effect<ReadonlyArray<IssueSummary>, IssueTrackerError>;
    readonly getIssue: (path: string, key: string) => Effect.Effect<IssueDetail, IssueTrackerError>;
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
const checkStatus = (
  response: TransportResponse,
  issues: boolean,
  now = Date.now(),
): Promise<void> => {
  if (response.status >= 200 && response.status < 300) return Promise.resolve();
  const rateLimited =
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers?.['x-ratelimit-remaining'] === '0' ||
        /rate limit|abuse detection/i.test(response.body)));
  const reason =
    response.status === 401
      ? 'TokenExpired'
      : rateLimited
        ? 'RateLimited'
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
  const retryAfter = response.headers?.['retry-after'];
  const reset = response.headers?.['x-ratelimit-reset'];
  const seconds = retryAfter === undefined ? NaN : Number(retryAfter);
  const date = retryAfter === undefined ? NaN : Date.parse(retryAfter);
  const resetAt =
    Number.isFinite(seconds) && seconds >= 0
      ? now + seconds * 1_000
      : Number.isFinite(date)
        ? date
        : reset !== undefined && Number.isFinite(Number(reset))
          ? Number(reset) * 1_000
          : undefined;
  return Promise.reject(
    new IssueTrackerError({
      reason,
      detail,
      ...(reason === 'RateLimited' && resetAt !== undefined ? { resetAt } : {}),
    }),
  );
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

const fromPromise = <A>(run: (now: number) => Promise<A>): Effect.Effect<A, IssueTrackerError> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Effect.tryPromise({
      try: () => run(now),
      catch: (error) =>
        error instanceof IssueTrackerError
          ? error
          : new IssueTrackerError({
              reason: 'TrackerError',
              detail: 'Issue tracker operation failed.',
            }),
    }),
  );

export const makeIssueTrackerRegistry = (transport: Execute): IssueTrackerRegistry => {
  const pending = new Map<string, Promise<TransportResponse>>();
  let githubRemaining = Infinity;
  let githubResetAt = Infinity;
  let githubBackoffUntil = 0;
  let githubBackoffStrikes = 0;
  let azureBackoffUntil = 0;
  let githubLogin: string | undefined;
  const active = new Map<TransportRequest['kind'], number>();
  const queues = new Map<TransportRequest['kind'], Array<() => void>>();
  const execute = (request: TransportRequest, now = Date.now()): Promise<TransportResponse> => {
    const key = JSON.stringify(request);
    const existing = pending.get(key);
    if (existing !== undefined) return existing;
    const run = async (): Promise<TransportResponse> => {
      if ((active.get(request.kind) ?? 0) >= 4) {
        await new Promise<void>((resolve) => {
          const queue = queues.get(request.kind) ?? [];
          queue.push(resolve);
          queues.set(request.kind, queue);
        });
      } else {
        active.set(request.kind, (active.get(request.kind) ?? 0) + 1);
      }
      try {
        const response = await transport(request);
        if (request.kind === 'azure-devops' && response.status === 429) {
          const retry = response.headers?.['retry-after'];
          const seconds = retry === undefined ? NaN : Number(retry);
          const date = retry === undefined ? NaN : Date.parse(retry);
          azureBackoffUntil =
            Number.isFinite(seconds) && seconds >= 0
              ? now + seconds * 1_000
              : Number.isFinite(date)
                ? date
                : now + 60_000;
        }
        if (request.kind === 'github') {
          const remaining = response.headers?.['x-ratelimit-remaining'];
          const reset = response.headers?.['x-ratelimit-reset'];
          if (remaining !== undefined && Number.isFinite(Number(remaining))) {
            githubRemaining = Number(remaining);
            if (reset === undefined) githubResetAt = now + 3_600_000;
          }
          if (reset !== undefined && Number.isFinite(Number(reset)))
            githubResetAt = Number(reset) * 1_000;
          const limited =
            response.status === 429 ||
            (response.status === 403 &&
              (remaining === '0' || /rate limit|abuse detection/i.test(response.body)));
          if (limited) {
            githubBackoffStrikes++;
            const retry = response.headers?.['retry-after'];
            const seconds = retry === undefined ? NaN : Number(retry);
            const date = retry === undefined ? NaN : Date.parse(retry);
            githubBackoffUntil =
              Number.isFinite(seconds) && seconds >= 0
                ? now + seconds * 1_000
                : Number.isFinite(date)
                  ? date
                  : reset !== undefined && Number.isFinite(Number(reset))
                    ? Number(reset) * 1_000
                    : now + Math.min(3_600_000, 60_000 * 2 ** (githubBackoffStrikes - 1));
          }
        }
        return response;
      } finally {
        const next = queues.get(request.kind)?.shift();
        if (next !== undefined) next();
        else active.set(request.kind, (active.get(request.kind) ?? 1) - 1);
      }
    };
    const result = run();
    pending.set(key, result);
    void result.then(
      () => pending.delete(key),
      () => pending.delete(key),
    );
    return result;
  };
  const registry = makePromiseRegistry(execute);
  const checkGitHubReadStatus = async (response: TransportResponse, now: number): Promise<void> => {
    try {
      await checkStatus(response, true, now);
    } catch (error) {
      if (error instanceof IssueTrackerError && error.reason === 'RateLimited')
        return Promise.reject(
          new IssueTrackerError({
            reason: 'RateLimited',
            detail: error.detail,
            resetAt: githubBackoffUntil,
          }),
        );
      return Promise.reject(error);
    }
  };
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
  const githubSummary = (entry: unknown): IssueSummary[] => {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      'pull_request' in entry ||
      !('number' in entry) ||
      typeof entry.number !== 'number'
    )
      return [];
    const value = (key: string): unknown => Reflect.get(entry, key);
    const string = (key: string) => (typeof value(key) === 'string' ? String(value(key)) : '');
    const names = (key: string, field: string): string[] => {
      const items = value(key);
      return Array.isArray(items)
        ? items.flatMap((item: unknown) =>
            typeof item === 'object' &&
            item !== null &&
            typeof Reflect.get(item, field) === 'string'
              ? [String(Reflect.get(item, field))]
              : [],
          )
        : [];
    };
    const user = value('user');
    const issueType = value('type');
    return [
      {
        key: IssueKey.make(String(entry.number)),
        title: string('title'),
        type:
          typeof issueType === 'object' &&
          issueType !== null &&
          typeof Reflect.get(issueType, 'name') === 'string'
            ? String(Reflect.get(issueType, 'name'))
            : 'Issue',
        state: string('state'),
        isClosed: string('state') === 'closed',
        assignedToMe: false,
        labels: names('labels', 'name'),
        assignees: names('assignees', 'login'),
        author:
          typeof user === 'object' &&
          user !== null &&
          typeof Reflect.get(user, 'login') === 'string'
            ? String(Reflect.get(user, 'login'))
            : '',
        updatedAt: string('updated_at'),
        commentCount: typeof value('comments') === 'number' ? Number(value('comments')) : 0,
        url: string('html_url'),
      },
    ];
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
      searchIssues: (path, scope, query, page, state, assignedOnly) =>
        fromPromise(async () => {
          const parts = path.split('/');
          if (parts.length !== 2 || parts.some((part) => !part || part === '.' || part === '..'))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid GitHub repository path.',
              }),
            );
          const qualifiers = [`repo:${path}`, 'is:issue', query];
          if (state !== undefined && state !== 'all') qualifiers.push(`is:${state}`);
          if (assignedOnly === true) qualifiers.push('assignee:@me');
          if (scope.startsWith('label:'))
            qualifiers.push(`label:"${scope.slice(6).replace(/"/g, '\\"')}"`);
          if (scope.startsWith('milestone:')) {
            const milestone = await execute({
              kind: 'github',
              url: `https://api.github.com/repos/${parts.map(encodeURIComponent).join('/')}/milestones/${encodeURIComponent(scope.slice(10))}`,
              method: 'GET',
            });
            await checkStatus(milestone, true);
            const parsed: unknown = JSON.parse(milestone.body);
            const title: unknown =
              typeof parsed === 'object' && parsed !== null
                ? Reflect.get(parsed, 'title')
                : undefined;
            if (typeof title !== 'string')
              return Promise.reject(
                new IssueTrackerError({
                  reason: 'TrackerError',
                  detail: 'Invalid GitHub milestone response.',
                }),
              );
            qualifiers.push(`milestone:"${title.replace(/"/g, '\\"')}"`);
          }
          const params = new URLSearchParams({
            q: qualifiers.join(' '),
            sort: 'updated',
            order: 'desc',
            per_page: '100',
            page: String(page),
          });
          const response = await execute({
            kind: 'github',
            url: `https://api.github.com/search/issues?${params}`,
            method: 'GET',
          });
          await checkStatus(response, true);
          const data: unknown = JSON.parse(response.body);
          const items: unknown =
            typeof data === 'object' && data !== null ? Reflect.get(data, 'items') : undefined;
          if (!Array.isArray(items))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid tracker response.',
              }),
            );
          const userResponse = await execute({
            kind: 'github',
            url: 'https://api.github.com/user',
            method: 'GET',
          });
          await checkStatus(userResponse, true);
          const user: unknown = JSON.parse(userResponse.body);
          const login: unknown =
            typeof user === 'object' && user !== null ? Reflect.get(user, 'login') : undefined;
          if (typeof login === 'string') githubLogin = login;
          return items.flatMap(githubSummary).map((issue) => ({
            ...issue,
            assignedToMe:
              typeof login === 'string' &&
              issue.assignees.some((name) => name.toLowerCase() === login.toLowerCase()),
          }));
        }),
      pollIssues: (
        path,
        scope,
        etag,
        page = 1,
        background = etag !== undefined,
        state = 'all',
        assignedOnly = false,
      ) =>
        fromPromise(async (now) => {
          if (background && now < githubBackoffUntil)
            return Promise.reject(
              new IssueTrackerError({
                reason: 'RateLimited',
                detail: 'GitHub is throttling requests.',
                resetAt: githubBackoffUntil,
              }),
            );
          if (background && githubRemaining < 200 && now < githubResetAt)
            return { unchanged: true as const, etag: etag ?? '' };
          const parts = path.split('/');
          if (parts.length !== 2 || parts.some((part) => !part || part === '.' || part === '..'))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid GitHub repository path.',
              }),
            );
          const params = new URLSearchParams({ state, sort: 'updated', per_page: '100' });
          if (assignedOnly) {
            if (githubLogin === undefined) {
              const response = await execute({
                kind: 'github',
                url: 'https://api.github.com/user',
                method: 'GET',
              });
              await checkStatus(response, true);
              const user: unknown = JSON.parse(response.body);
              const login: unknown =
                typeof user === 'object' && user !== null ? Reflect.get(user, 'login') : undefined;
              if (typeof login !== 'string')
                return Promise.reject(
                  new IssueTrackerError({
                    reason: 'TrackerError',
                    detail: 'Invalid GitHub user response.',
                  }),
                );
              githubLogin = login;
            }
            params.set('assignee', githubLogin);
          }
          if (scope.startsWith('label:')) params.set('labels', scope.slice(6));
          if (scope.startsWith('milestone:')) params.set('milestone', scope.slice(10));
          const response = await execute(
            {
              kind: 'github',
              url: `https://api.github.com/repos/${parts.map(encodeURIComponent).join('/')}/issues?${params}&page=1`,
              method: 'GET',
              ...(etag === undefined ? {} : { headers: { 'if-none-match': etag } }),
              background,
            },
            now,
          );
          const nextEtag = response.headers?.['etag'] ?? etag ?? '';
          if (response.status === 304) return { unchanged: true as const, etag: nextEtag };
          await checkGitHubReadStatus(response, now);
          const entries: unknown = JSON.parse(response.body);
          if (!Array.isArray(entries))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid tracker response.',
              }),
            );
          const collected = entries.flatMap(githubSummary);
          let rawPageLength = entries.length;
          let rawPage = 1;
          while (collected.length < page * 100 && rawPageLength === 100) {
            rawPage++;
            const next = await execute(
              {
                kind: 'github',
                url: `https://api.github.com/repos/${parts.map(encodeURIComponent).join('/')}/issues?${params}&page=${rawPage}`,
                method: 'GET',
                background,
              },
              now,
            );
            await checkGitHubReadStatus(next, now);
            const data: unknown = JSON.parse(next.body);
            if (!Array.isArray(data))
              return Promise.reject(
                new IssueTrackerError({
                  reason: 'TrackerError',
                  detail: 'Invalid tracker response.',
                }),
              );
            rawPageLength = data.length;
            collected.push(...data.flatMap(githubSummary));
          }
          const userResponse = await execute({
            kind: 'github',
            url: 'https://api.github.com/user',
            method: 'GET',
          });
          await checkGitHubReadStatus(userResponse, now);
          const user: unknown = JSON.parse(userResponse.body);
          const login: unknown =
            typeof user === 'object' && user !== null ? Reflect.get(user, 'login') : undefined;
          if (typeof login === 'string') githubLogin = login;
          githubBackoffStrikes = 0;
          githubBackoffUntil = 0;
          return {
            unchanged: false as const,
            etag: nextEtag,
            issues: collected.slice((page - 1) * 100, page * 100).map((issue) => ({
              ...issue,
              assignedToMe:
                typeof login === 'string' &&
                issue.assignees.some((name) => name.toLowerCase() === login.toLowerCase()),
            })),
          };
        }),
      listIssues: (path, scope) =>
        fromPromise(async () => {
          const parts = path.split('/');
          if (parts.length !== 2 || parts.some((part) => !part || part === '.' || part === '..'))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid GitHub repository path.',
              }),
            );
          const params = new URLSearchParams({ state: 'all', sort: 'updated', per_page: '100' });
          if (scope.startsWith('label:')) params.set('labels', scope.slice(6));
          if (scope.startsWith('milestone:')) params.set('milestone', scope.slice(10));
          const entries = await githubPages(
            `https://api.github.com/repos/${parts.map(encodeURIComponent).join('/')}/issues?${params}`,
            true,
          );
          const userResponse = await execute({
            kind: 'github',
            url: 'https://api.github.com/user',
            method: 'GET',
          });
          await checkStatus(userResponse, true);
          const user: unknown = JSON.parse(userResponse.body);
          const login: unknown =
            typeof user === 'object' && user !== null ? Reflect.get(user, 'login') : undefined;
          return entries.flatMap(githubSummary).map((issue) => ({
            ...issue,
            assignedToMe:
              typeof login === 'string' &&
              issue.assignees.some((name) => name.toLowerCase() === login.toLowerCase()),
          }));
        }),
      getIssue: (path, key) =>
        fromPromise(async () => {
          const parts = path.split('/');
          if (
            parts.length !== 2 ||
            parts.some((part) => !part || part === '.' || part === '..') ||
            !/^\d+$/.test(key)
          )
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid GitHub issue reference.',
              }),
            );
          const base = `https://api.github.com/repos/${parts.map(encodeURIComponent).join('/')}/issues/${key}`;
          const response = await execute({ kind: 'github', url: base, method: 'GET' });
          await checkStatus(response, true);
          const entry: unknown = JSON.parse(response.body);
          const summary = githubSummary(entry)[0];
          if (summary === undefined)
            return Promise.reject(
              new IssueTrackerError({ reason: 'NotFound', detail: 'Issue not found.' }),
            );
          const comments = await githubPages(`${base}/comments?per_page=100`, true);
          const issue = typeof entry === 'object' && entry !== null ? entry : {};
          const milestone: unknown = Reflect.get(issue, 'milestone');
          return {
            ...summary,
            body:
              typeof entry === 'object' &&
              entry !== null &&
              typeof Reflect.get(entry, 'body') === 'string'
                ? String(Reflect.get(entry, 'body'))
                : '',
            createdAt: String(Reflect.get(issue, 'created_at') ?? ''),
            milestone:
              typeof milestone === 'object' && milestone !== null
                ? String(Reflect.get(milestone, 'title') ?? '')
                : null,
            milestoneNumber:
              typeof milestone === 'object' &&
              milestone !== null &&
              typeof Reflect.get(milestone, 'number') === 'number'
                ? Number(Reflect.get(milestone, 'number'))
                : null,
            linked: [],
            comments: comments.flatMap((item: unknown) => {
              if (typeof item !== 'object' || item === null) return [];
              const user: unknown = Reflect.get(item, 'user');
              return [
                {
                  body: String(Reflect.get(item, 'body') ?? ''),
                  author:
                    typeof user === 'object' && user !== null
                      ? String(Reflect.get(user, 'login') ?? '')
                      : '',
                  createdAt: String(Reflect.get(item, 'created_at') ?? ''),
                },
              ];
            }),
          };
        }),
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
      listKeys: (path, scope) =>
        fromPromise(async () => {
          const parts = path.split('/');
          if (parts.length !== 2 || parts.some((part) => !part || part === '.' || part === '..'))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid Azure project path.',
              }),
            );
          const base = `https://dev.azure.com/${parts.map(encodeURIComponent).join('/')}/_apis/wit`;
          const quote = (value: string) => value.replace(/'/g, "''");
          let condition = `[System.TeamProject] = '${quote(parts[1] ?? '')}'`;
          if (scope.startsWith('area:'))
            condition += ` AND [System.AreaPath] UNDER '${quote(scope.slice(5))}'`;
          if (scope.startsWith('tag:'))
            condition += ` AND [System.Tags] CONTAINS '${quote(scope.slice(4))}'`;
          const saved = scope.startsWith('query:');
          const response = await execute({
            kind: 'azure-devops',
            url: `${base}/wiql${saved ? `/${encodeURIComponent(scope.slice(6))}` : ''}?api-version=7.1`,
            method: saved ? 'GET' : 'POST',
            ...(saved
              ? {}
              : {
                  body: JSON.stringify({
                    query: `SELECT [System.Id] FROM WorkItems WHERE ${condition}`,
                  }),
                }),
          });
          await checkStatus(response, true);
          const parsed: unknown = JSON.parse(response.body);
          const items: unknown =
            typeof parsed === 'object' && parsed !== null
              ? Reflect.get(parsed, 'workItems')
              : undefined;
          const relations: unknown =
            typeof parsed === 'object' && parsed !== null
              ? Reflect.get(parsed, 'workItemRelations')
              : undefined;
          const refs = Array.isArray(items)
            ? items
            : Array.isArray(relations)
              ? relations.flatMap((item: unknown) =>
                  typeof item === 'object' && item !== null ? [Reflect.get(item, 'target')] : [],
                )
              : [];
          return [
            ...new Set(
              refs.flatMap((item: unknown) =>
                typeof item === 'object' &&
                item !== null &&
                typeof Reflect.get(item, 'id') === 'number'
                  ? [String(Reflect.get(item, 'id'))]
                  : [],
              ),
            ),
          ];
        }),
      getIssue: (path, key) =>
        fromPromise(async () => {
          const parts = path.split('/');
          if (
            parts.length !== 2 ||
            parts.some((part) => !part || part === '.' || part === '..') ||
            !/^\d+$/.test(key)
          )
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid Azure issue reference.',
              }),
            );
          const base = `https://dev.azure.com/${parts.map(encodeURIComponent).join('/')}/_apis/wit`;
          const response = await execute({
            kind: 'azure-devops',
            url: `${base}/workitems/${key}?api-version=7.1`,
            method: 'GET',
          });
          await checkStatus(response, true);
          const item: unknown = JSON.parse(response.body);
          const fields: unknown =
            typeof item === 'object' && item !== null ? Reflect.get(item, 'fields') : null;
          if (typeof fields !== 'object' || fields === null)
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid tracker response.',
              }),
            );
          const field = (name: string) => Reflect.get(fields, `System.${name}`);
          const type = String(field('WorkItemType') ?? '');
          const state = String(field('State') ?? '');
          const states = await execute({
            kind: 'azure-devops',
            url: `${base}/workitemtypes/${encodeURIComponent(type)}/states?api-version=7.1`,
            method: 'GET',
          });
          await checkStatus(states, true);
          const parsed: unknown = JSON.parse(states.body);
          const values: unknown =
            typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'value') : [];
          const match: unknown = Array.isArray(values)
            ? values.find(
                (value: unknown) =>
                  typeof value === 'object' &&
                  value !== null &&
                  Reflect.get(value, 'name') === state,
              )
            : undefined;
          const category: unknown =
            typeof match === 'object' && match !== null
              ? Reflect.get(match, 'category')
              : undefined;
          const markdown = new TurndownService({ headingStyle: 'atx' });
          const comments: IssueDetail['comments'][number][] = [];
          let continuation: string | undefined;
          const seen = new Set<string>();
          do {
            const page = await execute({
              kind: 'azure-devops',
              url: `${base}/workItems/${key}/comments?api-version=7.1-preview.4${continuation === undefined ? '' : `&continuationToken=${encodeURIComponent(continuation)}`}`,
              method: 'GET',
            });
            await checkStatus(page, true);
            const data: unknown = JSON.parse(page.body);
            const items: unknown =
              typeof data === 'object' && data !== null ? Reflect.get(data, 'comments') : [];
            if (Array.isArray(items))
              for (const comment of items) {
                if (typeof comment !== 'object' || comment === null) continue;
                const user: unknown = Reflect.get(comment, 'createdBy');
                comments.push({
                  body: markdown.turndown(String(Reflect.get(comment, 'text') ?? '')),
                  author:
                    typeof user === 'object' && user !== null
                      ? String(Reflect.get(user, 'displayName') ?? '')
                      : '',
                  createdAt: String(Reflect.get(comment, 'createdDate') ?? ''),
                });
              }
            const bodyToken: unknown =
              typeof data === 'object' && data !== null
                ? Reflect.get(data, 'continuationToken')
                : undefined;
            continuation =
              page.headers?.['x-ms-continuationtoken'] ??
              (typeof bodyToken === 'string' ? bodyToken : undefined);
            if (continuation !== undefined && seen.has(continuation))
              return Promise.reject(
                new IssueTrackerError({
                  reason: 'TrackerError',
                  detail: 'Repeated continuation token.',
                }),
              );
            if (continuation !== undefined) seen.add(continuation);
          } while (continuation !== undefined && continuation !== '');
          const identity = (name: string) => {
            const value: unknown = field(name);
            return typeof value === 'object' && value !== null
              ? String(Reflect.get(value, 'displayName') ?? '')
              : '';
          };
          return {
            key: IssueKey.make(key),
            title: String(field('Title') ?? ''),
            type,
            state,
            isClosed: category === 'Completed' || category === 'Removed',
            assignedToMe: false,
            labels: String(field('Tags') ?? '')
              .split(';')
              .map((tag) => tag.trim())
              .filter(Boolean),
            assignees: [identity('AssignedTo')].filter(Boolean),
            author: identity('CreatedBy'),
            updatedAt: String(field('ChangedDate') ?? ''),
            commentCount: Number(field('CommentCount') ?? 0),
            url: `https://dev.azure.com/${parts.map(encodeURIComponent).join('/')}/_workitems/edit/${key}`,
            body: markdown.turndown(String(field('Description') ?? '')),
            createdAt: String(field('CreatedDate') ?? ''),
            milestone: null,
            comments,
            linked: [],
          };
        }),
      listIssues: (path, scope, changedAfter, query, page, background, state, assignedOnly) =>
        fromPromise(async (now) => {
          const executeAt: Execute = (request) => execute(request, now);
          if (background === true && now < azureBackoffUntil)
            return Promise.reject(
              new IssueTrackerError({
                reason: 'RateLimited',
                detail: 'Azure DevOps is throttling requests.',
                resetAt: azureBackoffUntil,
              }),
            );
          const parts = path.split('/');
          if (parts.length !== 2 || parts.some((part) => !part || part === '.' || part === '..'))
            return Promise.reject(
              new IssueTrackerError({
                reason: 'TrackerError',
                detail: 'Invalid Azure project path.',
              }),
            );
          const base = `https://dev.azure.com/${parts.map(encodeURIComponent).join('/')}/_apis/wit`;
          const quote = (value: string) => value.replace(/'/g, "''");
          let condition = `[System.TeamProject] = '${quote(parts[1] ?? '')}'`;
          const types = new Map<string, Map<string, string>>();
          let serverFiltered = false;
          if (state !== undefined && state !== 'all' && changedAfter === undefined) {
            const response = await executeAt({
              kind: 'azure-devops',
              url: `${base}/workitemtypes?api-version=7.1`,
              method: 'GET',
            });
            await checkStatus(response, true, now);
            const parsed: unknown = JSON.parse(response.body);
            const values: unknown =
              typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'value') : [];
            const names = Array.isArray(values)
              ? values.flatMap((item: unknown) =>
                  typeof item === 'object' &&
                  item !== null &&
                  typeof Reflect.get(item, 'name') === 'string'
                    ? [String(Reflect.get(item, 'name'))]
                    : [],
                )
              : [];
            const clauses: string[] = [];
            for (const name of names) {
              const response = await executeAt({
                kind: 'azure-devops',
                url: `${base}/workitemtypes/${encodeURIComponent(name)}/states?api-version=7.1`,
                method: 'GET',
              });
              await checkStatus(response, true, now);
              const parsed: unknown = JSON.parse(response.body);
              const values: unknown =
                typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'value') : [];
              const mapping = new Map<string, string>();
              if (Array.isArray(values))
                for (const item of values)
                  if (
                    typeof item === 'object' &&
                    item !== null &&
                    typeof Reflect.get(item, 'name') === 'string' &&
                    typeof Reflect.get(item, 'category') === 'string'
                  )
                    mapping.set(
                      String(Reflect.get(item, 'name')),
                      String(Reflect.get(item, 'category')),
                    );
              types.set(name, mapping);
              const closed = [...mapping]
                .filter(([, category]) => category === 'Completed' || category === 'Removed')
                .map(([name]) => `'${quote(name)}'`);
              if (state === 'closed' && closed.length > 0)
                clauses.push(
                  `([System.WorkItemType] = '${quote(name)}' AND [System.State] IN (${closed.join(', ')}))`,
                );
              if (state === 'open')
                clauses.push(
                  `([System.WorkItemType] = '${quote(name)}'${closed.length > 0 ? ` AND [System.State] NOT IN (${closed.join(', ')})` : ''})`,
                );
            }
            if (names.length > 0) {
              if (state === 'open')
                clauses.push(
                  `[System.WorkItemType] NOT IN (${names.map((name) => `'${quote(name)}'`).join(', ')})`,
                );
              condition += ` AND (${clauses.length > 0 ? clauses.join(' OR ') : '[System.Id] = 0'})`;
              serverFiltered = true;
            }
          }
          if (changedAfter !== undefined)
            condition += ` AND [System.ChangedDate] >= '${quote(changedAfter)}'`;
          if (query !== undefined && query.length >= 2)
            condition += ` AND [System.Title] CONTAINS '${quote(query)}'`;
          if (assignedOnly === true) condition += ' AND [System.AssignedTo] = @Me';
          if (scope.startsWith('area:'))
            condition += ` AND [System.AreaPath] UNDER '${quote(scope.slice(5))}'`;
          if (scope.startsWith('tag:'))
            condition += ` AND [System.Tags] CONTAINS '${quote(scope.slice(4))}'`;
          const saved = scope.startsWith('query:');
          const response = await executeAt({
            kind: 'azure-devops',
            url: `${base}/wiql${saved ? `/${encodeURIComponent(scope.slice(6))}` : ''}?api-version=7.1`,
            method: saved ? 'GET' : 'POST',
            ...(saved
              ? {}
              : {
                  body: JSON.stringify({
                    query: `SELECT [System.Id] FROM WorkItems WHERE ${condition} ORDER BY [System.ChangedDate] DESC`,
                  }),
                }),
          });
          await checkStatus(response, true, now);
          const result: unknown = JSON.parse(response.body);
          const workItems: unknown =
            typeof result === 'object' && result !== null ? Reflect.get(result, 'workItems') : [];
          const relations: unknown =
            typeof result === 'object' && result !== null
              ? Reflect.get(result, 'workItemRelations')
              : [];
          const references = Array.isArray(workItems)
            ? workItems
            : Array.isArray(relations)
              ? relations.flatMap((relation: unknown) =>
                  typeof relation === 'object' && relation !== null
                    ? [Reflect.get(relation, 'target')]
                    : [],
                )
              : [];
          let ids = [
            ...new Set(
              references.flatMap((item: unknown) =>
                typeof item === 'object' &&
                item !== null &&
                typeof Reflect.get(item, 'id') === 'number'
                  ? [Number(Reflect.get(item, 'id'))]
                  : [],
              ),
            ),
          ];
          if (
            saved &&
            (changedAfter !== undefined ||
              query !== undefined ||
              serverFiltered ||
              assignedOnly === true)
          ) {
            const narrowed = await executeAt({
              kind: 'azure-devops',
              url: `${base}/wiql?api-version=7.1`,
              method: 'POST',
              body: JSON.stringify({
                query: `SELECT [System.Id] FROM WorkItems WHERE ${condition} ORDER BY [System.ChangedDate] DESC`,
              }),
            });
            await checkStatus(narrowed, true, now);
            const parsed: unknown = JSON.parse(narrowed.body);
            const values: unknown =
              typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'workItems') : [];
            const matches = new Set(
              Array.isArray(values)
                ? values.flatMap((item: unknown) =>
                    typeof item === 'object' &&
                    item !== null &&
                    typeof Reflect.get(item, 'id') === 'number'
                      ? [Number(Reflect.get(item, 'id'))]
                      : [],
                  )
                : [],
            );
            ids = ids.filter((id) => matches.has(id));
          }
          const pageIds =
            page === undefined ||
            changedAfter !== undefined ||
            (state !== undefined && state !== 'all' && !serverFiltered)
              ? ids
              : ids.slice((page - 1) * 100, page * 100);
          const entries: unknown[] = [];
          for (let i = 0; i < pageIds.length; i += 200) {
            const batch = await executeAt({
              kind: 'azure-devops',
              url: `${base}/workitemsbatch?api-version=7.1`,
              method: 'POST',
              body: JSON.stringify({
                ids: pageIds.slice(i, i + 200),
                fields: [
                  'System.Id',
                  'System.Title',
                  'System.WorkItemType',
                  'System.State',
                  'System.Tags',
                  'System.AssignedTo',
                  'System.CreatedBy',
                  'System.ChangedDate',
                  'System.CommentCount',
                ],
              }),
            });
            await checkStatus(batch, true, now);
            const parsed: unknown = JSON.parse(batch.body);
            const values: unknown =
              typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'value') : [];
            if (Array.isArray(values)) entries.push(...values);
          }
          const profileResponse = await executeAt({
            kind: 'azure-devops',
            url: 'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1',
            method: 'GET',
          });
          await checkStatus(profileResponse, true, now);
          const profile: unknown = JSON.parse(profileResponse.body);
          const profileId: unknown =
            typeof profile === 'object' && profile !== null
              ? Reflect.get(profile, 'id')
              : undefined;
          const summaries: IssueSummary[] = [];
          for (const entry of entries) {
            if (typeof entry !== 'object' || entry === null) continue;
            const fields: unknown = Reflect.get(entry, 'fields');
            if (typeof fields !== 'object' || fields === null) continue;
            const field = (name: string) => Reflect.get(fields, `System.${name}`);
            const type = String(field('WorkItemType') ?? '');
            if (!types.has(type)) {
              const states = await executeAt({
                kind: 'azure-devops',
                url: `${base}/workitemtypes/${encodeURIComponent(type)}/states?api-version=7.1`,
                method: 'GET',
              });
              await checkStatus(states, true, now);
              const parsed: unknown = JSON.parse(states.body);
              const values: unknown =
                typeof parsed === 'object' && parsed !== null
                  ? (Reflect.get(parsed, 'value') ?? Reflect.get(parsed, 'states'))
                  : [];
              const mapping = new Map<string, string>();
              if (Array.isArray(values))
                for (const value of values)
                  if (
                    typeof value === 'object' &&
                    value !== null &&
                    typeof Reflect.get(value, 'name') === 'string' &&
                    typeof Reflect.get(value, 'category') === 'string'
                  )
                    mapping.set(
                      String(Reflect.get(value, 'name')),
                      String(Reflect.get(value, 'category')),
                    );
              types.set(type, mapping);
            }
            const state = String(field('State') ?? '');
            const category = types.get(type)?.get(state);
            const identity = (name: string) => {
              const value: unknown = field(name);
              return typeof value === 'object' && value !== null
                ? String(Reflect.get(value, 'displayName') ?? '')
                : '';
            };
            const id = String(Reflect.get(entry, 'id') ?? '');
            const assigned: unknown = field('AssignedTo');
            summaries.push({
              key: IssueKey.make(id),
              title: String(field('Title') ?? ''),
              type,
              state,
              isClosed: category === 'Completed' || category === 'Removed',
              assignedToMe:
                typeof profileId === 'string' &&
                typeof assigned === 'object' &&
                assigned !== null &&
                Reflect.get(assigned, 'id') === profileId,
              labels: String(field('Tags') ?? '')
                .split(';')
                .map((tag) => tag.trim())
                .filter(Boolean),
              assignees: [identity('AssignedTo')].filter(Boolean),
              author: identity('CreatedBy'),
              updatedAt: String(field('ChangedDate') ?? ''),
              commentCount: Number(field('CommentCount') ?? 0),
              url: `https://dev.azure.com/${parts.map(encodeURIComponent).join('/')}/_workitems/edit/${id}`,
            });
          }
          const filtered =
            state === undefined || state === 'all'
              ? summaries
              : summaries.filter((issue) => issue.isClosed === (state === 'closed'));
          return state !== undefined &&
            state !== 'all' &&
            page !== undefined &&
            changedAfter === undefined &&
            !serverFiltered
            ? filtered.slice((page - 1) * 100, page * 100)
            : filtered;
        }),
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
