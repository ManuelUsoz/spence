import { Effect } from 'effect';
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
    readonly listIssues: (
      path: string,
      scope: string,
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
          return {
            ...summary,
            body:
              typeof entry === 'object' &&
              entry !== null &&
              typeof Reflect.get(entry, 'body') === 'string'
                ? String(Reflect.get(entry, 'body'))
                : '',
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
            comments,
            linked: [],
          };
        }),
      listIssues: (path, scope) =>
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
                    query: `SELECT [System.Id] FROM WorkItems WHERE ${condition} ORDER BY [System.ChangedDate] DESC`,
                  }),
                }),
          });
          await checkStatus(response, true);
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
          const ids = [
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
          const entries: unknown[] = [];
          for (let i = 0; i < ids.length; i += 200) {
            const batch = await execute({
              kind: 'azure-devops',
              url: `${base}/workitemsbatch?api-version=7.1`,
              method: 'POST',
              body: JSON.stringify({
                ids: ids.slice(i, i + 200),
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
            await checkStatus(batch, true);
            const parsed: unknown = JSON.parse(batch.body);
            const values: unknown =
              typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'value') : [];
            if (Array.isArray(values)) entries.push(...values);
          }
          const profileResponse = await execute({
            kind: 'azure-devops',
            url: 'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1',
            method: 'GET',
          });
          await checkStatus(profileResponse, true);
          const profile: unknown = JSON.parse(profileResponse.body);
          const profileId: unknown =
            typeof profile === 'object' && profile !== null
              ? Reflect.get(profile, 'id')
              : undefined;
          const types = new Map<string, Map<string, string>>();
          const summaries: IssueSummary[] = [];
          for (const entry of entries) {
            if (typeof entry !== 'object' || entry === null) continue;
            const fields: unknown = Reflect.get(entry, 'fields');
            if (typeof fields !== 'object' || fields === null) continue;
            const field = (name: string) => Reflect.get(fields, `System.${name}`);
            const type = String(field('WorkItemType') ?? '');
            if (!types.has(type)) {
              const states = await execute({
                kind: 'azure-devops',
                url: `${base}/workitemtypes/${encodeURIComponent(type)}/states?api-version=7.1`,
                method: 'GET',
              });
              await checkStatus(states, true);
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
          return summaries;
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
