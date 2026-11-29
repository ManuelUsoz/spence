import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { TestClock } from 'effect/testing';
import { makeIssueTrackerRegistry } from './issue-tracker';

describe('IssueTrackerRegistry', () => {
  it.effect('hydrates work items returned by an Azure tree saved query', () =>
    Effect.gen(function* () {
      let ids: unknown;
      const registry = makeIssueTrackerRegistry(async (request) => {
        if (request.url.includes('/wiql/'))
          return {
            status: 200,
            body: JSON.stringify({
              workItemRelations: [
                { target: { id: 21 } },
                { source: { id: 21 }, target: { id: 22 } },
              ],
            }),
          };
        if (request.url.includes('workitemsbatch')) {
          ids = JSON.parse(request.body ?? '{}').ids;
          return { status: 200, body: '{"value":[]}' };
        }
        return { status: 200, body: '{}' };
      });
      yield* registry.azure.listIssues('org/project', 'query:abc');
      expect(ids).toEqual([21, 22]);
    }),
  );
  it.effect('hydrates Azure results in batches of at most 200', () =>
    Effect.gen(function* () {
      const batches: number[][] = [];
      const registry = makeIssueTrackerRegistry(async (request) => {
        if (request.url.includes('/wiql'))
          return {
            status: 200,
            body: JSON.stringify({
              workItems: Array.from({ length: 201 }, (_, index) => ({ id: index + 1 })),
            }),
          };
        if (request.url.includes('workitemsbatch')) {
          const body: { ids: number[] } = JSON.parse(request.body ?? '{}');
          batches.push(body.ids);
          return { status: 200, body: JSON.stringify({ value: [] }) };
        }
        return { status: 200, body: '{}' };
      });
      yield* registry.azure.listIssues('org/project', 'tag:urgent');
      expect(batches.map((batch) => batch.length)).toEqual([200, 1]);
    }),
  );
  it.effect('reads Azure descriptions and paged comments as Markdown', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async (request) => ({
        status: 200,
        body: request.url.includes('/comments')
          ? request.url.includes('continuationToken=next')
            ? JSON.stringify({
                comments: [
                  {
                    text: '<p>Second</p>',
                    createdBy: { displayName: 'Bob' },
                    createdDate: '2026-01-02',
                  },
                ],
              })
            : JSON.stringify({
                comments: [
                  {
                    text: '<p><strong>First</strong></p>',
                    createdBy: { displayName: 'Alice' },
                    createdDate: '2026-01-01',
                  },
                ],
              })
          : request.url.includes('/workitemtypes/')
            ? JSON.stringify({ value: [{ name: 'Active', category: 'In Progress' }] })
            : JSON.stringify({
                id: 10,
                fields: {
                  'System.Title': 'Bug',
                  'System.WorkItemType': 'Bug',
                  'System.State': 'Active',
                  'System.Description': '<p>Hello <strong>world</strong></p>',
                },
              }),
        ...(request.url.includes('/comments') && !request.url.includes('continuationToken=next')
          ? { headers: { 'x-ms-continuationtoken': 'next' } }
          : {}),
      }));
      const issue = yield* registry.azure.getIssue('org/project', '10');
      expect(issue).toMatchObject({
        body: 'Hello **world**',
        comments: [
          { body: '**First**', author: 'Alice' },
          { body: 'Second', author: 'Bob' },
        ],
        linked: [],
      });
    }),
  );
  it.effect('lists Azure issues in the selected area and keeps Resolved open', () =>
    Effect.gen(function* () {
      const requests: Array<{ url: string; body?: string }> = [];
      const registry = makeIssueTrackerRegistry(async (request) => {
        requests.push(request);
        return {
          status: 200,
          body: request.url.includes('/wiql')
            ? JSON.stringify({ workItems: [{ id: 10 }, { id: 11 }] })
            : request.url.includes('/workitemtypes/')
              ? JSON.stringify({
                  states: [
                    { name: 'Resolved', category: 'Resolved' },
                    { name: 'Done', category: 'Completed' },
                  ],
                })
              : JSON.stringify({
                  value: [
                    {
                      id: 10,
                      fields: {
                        'System.Title': 'Bug',
                        'System.WorkItemType': 'Bug',
                        'System.State': 'Resolved',
                      },
                    },
                    {
                      id: 11,
                      fields: {
                        'System.Title': 'Done',
                        'System.WorkItemType': 'Bug',
                        'System.State': 'Done',
                      },
                    },
                  ],
                }),
        };
      });
      const issues = yield* registry.azure.listIssues('org/project', 'area:project\\Team');
      expect(requests[0]?.body).toContain('[System.AreaPath] UNDER');
      expect(issues).toEqual([
        expect.objectContaining({ key: '10', type: 'Bug', state: 'Resolved', isClosed: false }),
        expect.objectContaining({ key: '11', state: 'Done', isClosed: true }),
      ]);
    }),
  );
  it.effect('reads a GitHub issue and its comments as Markdown', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async (request) => ({
        status: 200,
        body: request.url.includes('/comments')
          ? JSON.stringify([
              { body: '**Comment**', user: { login: 'alice' }, created_at: '2026-01-01' },
            ])
          : JSON.stringify({
              number: 12,
              title: 'Fix',
              type: { name: 'Bug' },
              body: 'Description',
              state: 'open',
              labels: [],
              assignees: [],
              user: { login: 'author' },
              updated_at: '2026-01-01',
              comments: 1,
              html_url: 'https://github.com/o/r/issues/12',
            }),
      }));
      const detail = yield* registry.github.getIssue('o/r', '12');
      expect(detail).toMatchObject({
        key: '12',
        body: 'Description',
        linked: [],
        comments: [{ body: '**Comment**', author: 'alice', createdAt: '2026-01-01' }],
      });
    }),
  );
  it.effect('lists scoped GitHub issues without pull requests', () =>
    Effect.gen(function* () {
      const urls: string[] = [];
      const registry = makeIssueTrackerRegistry(async (request) => {
        urls.push(request.url);
        return {
          status: 200,
          body: JSON.stringify([
            {
              number: 12,
              title: 'Fix',
              state: 'closed',
              type: { name: 'Bug' },
              labels: [{ name: 'bug' }],
              assignees: [],
              user: { login: 'author' },
              updated_at: '2026-01-01',
              comments: 2,
              html_url: 'https://github.com/o/r/issues/12',
            },
            { number: 13, title: 'PR', pull_request: {}, state: 'open' },
          ]),
        };
      });
      const issues = yield* registry.github.listIssues('o/r', 'label:bug');
      expect(urls[0]).toContain('labels=bug');
      expect(issues).toEqual([
        expect.objectContaining({
          key: '12',
          title: 'Fix',
          type: 'Bug',
          state: 'closed',
          isClosed: true,
          labels: ['bug'],
          author: 'author',
          commentCount: 2,
        }),
      ]);
    }),
  );
  it('suggests tracker projects from supported Git remotes', () => {
    const registry = makeIssueTrackerRegistry(async () => ({ status: 200, body: '{}' }));
    expect(registry.parseRemoteUrl('git@github.com:owner/repo.git')).toEqual({
      kind: 'github-issues',
      canonicalPath: 'owner/repo',
    });
    expect(registry.parseRemoteUrl('https://dev.azure.com/org/project/_git/repo')).toEqual({
      kind: 'azure-boards',
      canonicalPath: 'org/project',
    });
    expect(registry.parseRemoteUrl('https://org.visualstudio.com/project/_git/repo')).toEqual({
      kind: 'azure-boards',
      canonicalPath: 'org/project',
    });
    expect(registry.parseRemoteUrl('https://example.com/org/repo')).toBeNull();
  });
  it.effect('discovers GitHub scopes including the entire project', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async (request) => ({
        status: 200,
        body: request.url.includes('/labels')
          ? '[{"name":"bug"}]'
          : '[{"number":3,"title":"Next"}]',
      }));
      expect(yield* registry.github.discoverScopes('owner/repo')).toEqual([
        { opaque: 'all', label: 'Entire project' },
        { opaque: 'label:bug', label: 'Label: bug' },
        { opaque: 'milestone:3', label: 'Milestone: Next' },
      ]);
    }),
  );
  it.effect('discovers accessible GitHub tracker projects', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async () => ({
        status: 200,
        body: '[{"full_name":"owner/repo"}]',
      }));
      expect(yield* registry.github.discoverProjects()).toEqual([
        { kind: 'github-issues', canonicalPath: 'owner/repo' },
      ]);
    }),
  );
  it.effect('discovers GitHub projects beyond the first page', () =>
    Effect.gen(function* () {
      const urls: string[] = [];
      const registry = makeIssueTrackerRegistry(async (request) => {
        urls.push(request.url);
        return {
          status: 200,
          body: JSON.stringify(
            request.url.includes('page=2')
              ? [{ full_name: 'late/project' }]
              : Array.from({ length: 100 }, (_, i) => ({ full_name: `owner/repo${i}` })),
          ),
        };
      });
      const projects = yield* registry.github.discoverProjects();
      expect(projects).toHaveLength(101);
      expect(projects[100]).toEqual({ kind: 'github-issues', canonicalPath: 'late/project' });
      expect(urls).toHaveLength(2);
    }),
  );
  it.effect('follows Azure continuation tokens when discovering projects', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async (request) =>
        request.url.includes('continuationToken=next')
          ? { status: 200, body: '{"value":[{"name":"Second"}]}' }
          : {
              status: 200,
              body: '{"value":[{"name":"First"}]}',
              headers: { 'x-ms-continuationtoken': 'next' },
            },
      );
      expect(yield* registry.azure.discoverProjects('org')).toEqual([
        { kind: 'azure-boards', canonicalPath: 'org/First' },
        { kind: 'azure-boards', canonicalPath: 'org/Second' },
      ]);
    }),
  );
  it.effect('follows Azure continuation tokens when discovering tags', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async (request) => {
        if (request.url.includes('classificationnodes')) return { status: 200, body: '{}' };
        if (request.url.includes('/queries')) return { status: 200, body: '{"value":[]}' };
        return request.url.includes('continuationToken=next')
          ? { status: 200, body: '{"value":[{"name":"second"}]}' }
          : {
              status: 200,
              body: '{"value":[{"name":"first"}]}',
              headers: { 'x-ms-continuationtoken': 'next' },
            };
      });
      expect(yield* registry.azure.discoverScopes('org/project')).toEqual([
        { opaque: 'all', label: 'Entire project' },
        { opaque: 'tag:first', label: 'Tag: first' },
        { opaque: 'tag:second', label: 'Tag: second' },
      ]);
    }),
  );
  it.effect('discovers scopes beyond the first GitHub page', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async (request) => ({
        status: 200,
        body: JSON.stringify(
          request.url.includes('/milestones')
            ? []
            : request.url.includes('page=2')
              ? [{ name: 'last' }]
              : Array.from({ length: 100 }, (_, i) => ({ name: `label${i}` })),
        ),
      }));
      const scopes = yield* registry.github.discoverScopes('owner/repo');
      expect(scopes).toHaveLength(102);
      expect(scopes[101]).toEqual({ opaque: 'label:last', label: 'Label: last' });
    }),
  );
  it.effect('discovers Azure area paths, saved queries, and tags', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async (request) => ({
        status: 200,
        body: request.url.includes('classificationnodes')
          ? '{"name":"Project","path":"\\\\Project\\\\Area","children":[{"name":"Team","path":"\\\\Project\\\\Area\\\\Team"}]}'
          : request.url.includes('/queries')
            ? '{"value":[{"id":"q1","name":"My query"}]}'
            : '{"value":[{"name":"urgent"}]}',
      }));
      expect(yield* registry.azure.discoverScopes('org/Project')).toEqual([
        { opaque: 'all', label: 'Entire project' },
        { opaque: 'area:Project', label: 'Area Path: Project' },
        { opaque: 'area:Project\\Team', label: 'Area Path: Project\\Team' },
        { opaque: 'query:q1', label: 'Saved query: My query' },
        { opaque: 'tag:urgent', label: 'Tag: urgent' },
      ]);
    }),
  );
  it.effect('normalizes a GitHub permission failure without changing host authentication', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async () => ({ status: 403, body: '{}' }));
      expect(yield* Effect.flip(registry.github.checkIssues('owner/repo'))).toMatchObject({
        reason: 'Forbidden',
        detail: expect.stringContaining('Issues: read'),
      });
    }),
  );
  it.effect('reports disabled GitHub Issues inline', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async () => ({ status: 410, body: '{}' }));
      expect((yield* Effect.flip(registry.github.checkIssues('owner/repo'))).reason).toBe(
        'TrackerUnavailable',
      );
    }),
  );
  it.effect('rejects an Azure login page returned instead of an authenticated profile', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async () => ({
        status: 203,
        body: '<html>sign in</html>',
      }));
      expect(yield* Effect.flip(registry.azure.verify())).toMatchObject({
        reason: 'NotAuthenticated',
      });
    }),
  );
  it.effect('verifies the Azure account using the tracker transport', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async (request) => {
        expect(request.url).toContain('vssps.visualstudio.com');
        return { status: 200, body: '{"id":"user-1"}' };
      });
      expect(yield* registry.azure.verify()).toBeUndefined();
    }),
  );
});

it('coalesces identical concurrent GitHub reads', async () => {
  let calls = 0;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const registry = makeIssueTrackerRegistry(async () => {
    calls++;
    await gate;
    return { status: 200, body: '[]' };
  });
  const first = Effect.runPromise(registry.github.checkIssues('owner/repo'));
  const second = Effect.runPromise(registry.github.checkIssues('owner/repo'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(calls).toBe(1);
  release?.();
  await Promise.all([first, second]);
});

it('limits concurrent reads per tracker to four', async () => {
  const releases: Array<() => void> = [];
  let active = 0;
  let maximum = 0;
  const registry = makeIssueTrackerRegistry(async () => {
    active++;
    maximum = Math.max(maximum, active);
    await new Promise<void>((resolve) => releases.push(resolve));
    active--;
    return { status: 200, body: '[]' };
  });
  const reads = Array.from({ length: 5 }, (_, index) =>
    Effect.runPromise(registry.github.checkIssues(`owner/repo${index}`)),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(active).toBe(4);
  releases.shift()?.();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(maximum).toBe(4);
  for (const release of releases) release();
  await Promise.all(reads);
});

it.effect('skips GitHub list hydration after a not-modified response', () =>
  Effect.gen(function* () {
    const requests: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
    const registry = makeIssueTrackerRegistry(async (request) => {
      requests.push(request);
      return { status: 304, body: '', headers: { etag: '"v1"' } };
    });
    const result = yield* registry.github.pollIssues('owner/repo', 'all', '"v1"');
    expect(result).toEqual({ unchanged: true, etag: '"v1"' });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers?.['if-none-match']).toBe('"v1"');
  }),
);

it.effect('skips background GitHub polls when the shared budget is below 200', () =>
  Effect.gen(function* () {
    let calls = 0;
    const registry = makeIssueTrackerRegistry(async (request) => {
      calls++;
      return request.url.endsWith('/user')
        ? { status: 200, body: '{"login":"me"}' }
        : { status: 200, body: '[]', headers: { etag: 'v1', 'x-ratelimit-remaining': '199' } };
    });
    yield* registry.github.pollIssues('owner/repo', 'all');
    const before = calls;
    const result = yield* registry.github.pollIssues('owner/repo', 'all', 'v1');
    expect(result).toEqual({ unchanged: true, etag: 'v1' });
    expect(calls).toBe(before);
  }),
);

it.effect('limits an Azure delta sync to items changed since the overlap timestamp', () =>
  Effect.gen(function* () {
    let query = '';
    let hydrated: unknown;
    const registry = makeIssueTrackerRegistry(async (request) => {
      if (request.url.includes('/wiql')) {
        query = JSON.parse(request.body ?? '{}').query;
        return { status: 200, body: '{"workItems":[{"id":42}]}' };
      }
      if (request.url.includes('workitemsbatch')) {
        hydrated = JSON.parse(request.body ?? '{}').ids;
        return { status: 200, body: '{"value":[]}' };
      }
      return { status: 200, body: '{}' };
    });
    yield* registry.azure.listIssues('org/project', 'all', '2026-01-02T03:02:00.000Z');
    expect(query).toContain("[System.ChangedDate] >= '2026-01-02T03:02:00.000Z'");
    expect(hydrated).toEqual([42]);
  }),
);

it.effect('uses GitHub issue search for a text query', () =>
  Effect.gen(function* () {
    let searchUrl = '';
    const registry = makeIssueTrackerRegistry(async (request) => {
      if (request.url.includes('/search/issues')) {
        searchUrl = request.url;
        return { status: 200, body: '{"items":[]}' };
      }
      return { status: 200, body: '{"login":"me"}' };
    });
    yield* registry.github.searchIssues('owner/repo', 'all', 'login', 1);
    const query = new URL(searchUrl).searchParams.get('q');
    expect(query).toContain('is:issue');
    expect(query).toContain('repo:owner/repo');
    expect(query).toContain('login');
  }),
);

it.effect('uses WIQL Contains for Azure text search', () =>
  Effect.gen(function* () {
    let query = '';
    const registry = makeIssueTrackerRegistry(async (request) => {
      if (request.url.includes('/wiql')) {
        query = JSON.parse(request.body ?? '{}').query;
        return { status: 200, body: '{"workItems":[]}' };
      }
      return { status: 200, body: '{}' };
    });
    yield* registry.azure.listIssues('org/project', 'all', undefined, 'login');
    expect(query).toContain("[System.Title] CONTAINS 'login'");
  }),
);

it.effect('recognizes a GitHub rate limit and exposes its reset time', () =>
  Effect.gen(function* () {
    const registry = makeIssueTrackerRegistry(async () => ({
      status: 403,
      body: '{"message":"API rate limit exceeded"}',
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000000000' },
    }));
    const error = yield* Effect.flip(registry.github.checkIssues('owner/repo'));
    expect(error.reason).toBe('RateLimited');
    expect(error.resetAt).toBe(2_000_000_000_000);
  }),
);

it.effect('suspends GitHub background reads after secondary throttling', () =>
  Effect.gen(function* () {
    let calls = 0;
    const registry = makeIssueTrackerRegistry(async () => {
      calls++;
      return { status: 403, body: '{"message":"secondary rate limit"}' };
    });
    const first = yield* Effect.flip(registry.github.pollIssues('owner/repo', 'all', 'v1'));
    expect(first.reason).toBe('RateLimited');
    const second = yield* Effect.flip(registry.github.pollIssues('owner/repo', 'all', 'v1'));
    expect(second.reason).toBe('RateLimited');
    expect(calls).toBe(1);
    yield* TestClock.adjust('61 seconds');
    yield* Effect.flip(registry.github.pollIssues('owner/repo', 'all', 'v1'));
    expect(calls).toBe(2);
  }),
);

it.effect('suspends Azure background sync until Retry-After', () =>
  Effect.gen(function* () {
    let calls = 0;
    const registry = makeIssueTrackerRegistry(async () => {
      calls++;
      return { status: 429, body: '{}', headers: { 'retry-after': '60' } };
    });
    const first = yield* Effect.flip(
      registry.azure.listIssues('org/project', 'all', undefined, undefined, 1, true),
    );
    expect(first.reason).toBe('RateLimited');
    const second = yield* Effect.flip(
      registry.azure.listIssues('org/project', 'all', undefined, undefined, 1, true),
    );
    expect(second.reason).toBe('RateLimited');
    expect(calls).toBe(1);
    yield* TestClock.adjust('61 seconds');
    yield* Effect.flip(
      registry.azure.listIssues('org/project', 'all', undefined, undefined, 1, true),
    );
    expect(calls).toBe(2);
  }),
);

it.effect('intersects Azure saved-query results with changed IDs', () =>
  Effect.gen(function* () {
    let hydrated: unknown;
    const registry = makeIssueTrackerRegistry(async (request) => {
      if (request.url.includes('/wiql/'))
        return { status: 200, body: '{"workItems":[{"id":1},{"id":2}]}' };
      if (request.url.includes('/wiql?'))
        return { status: 200, body: '{"workItems":[{"id":2},{"id":3}]}' };
      if (request.url.includes('workitemsbatch')) {
        hydrated = JSON.parse(request.body ?? '{}').ids;
        return { status: 200, body: '{"value":[]}' };
      }
      return { status: 200, body: '{}' };
    });
    yield* registry.azure.listIssues('org/project', 'query:abc', '2026-01-02T03:02:00.000Z');
    expect(hydrated).toEqual([2]);
  }),
);

it.effect('requests the selected GitHub state and assignee', () =>
  Effect.gen(function* () {
    let listUrl = '';
    const registry = makeIssueTrackerRegistry(async (request) => {
      if (request.url.endsWith('/user')) return { status: 200, body: '{"login":"alice"}' };
      listUrl = request.url;
      return { status: 200, body: '[]' };
    });
    yield* registry.github.pollIssues('owner/repo', 'all', undefined, 1, false, 'closed', true);
    const params = new URL(listUrl).searchParams;
    expect(params.get('state')).toBe('closed');
    expect(params.get('assignee')).toBe('alice');
  }),
);

it.effect('paginates Azure closed results using native state categories', () =>
  Effect.gen(function* () {
    let query = '';
    let hydrated: unknown[] = [];
    const registry = makeIssueTrackerRegistry(async (request) => {
      if (request.url.includes('/workitemtypes?'))
        return { status: 200, body: '{"value":[{"name":"Bug"}]}' };
      if (request.url.includes('/workitemtypes/Bug/states'))
        return {
          status: 200,
          body: '{"value":[{"name":"Active","category":"InProgress"},{"name":"Resolved","category":"Completed"}]}',
        };
      if (request.url.includes('/wiql')) {
        query = JSON.parse(request.body ?? '{}').query;
        return {
          status: 200,
          body: JSON.stringify({
            workItems: Array.from({ length: 201 }, (_, index) => ({ id: index + 1 })),
          }),
        };
      }
      if (request.url.includes('workitemsbatch')) {
        hydrated = JSON.parse(request.body ?? '{}').ids;
        return { status: 200, body: '{"value":[]}' };
      }
      return { status: 200, body: '{}' };
    });
    yield* registry.azure.listIssues(
      'org/project',
      'all',
      undefined,
      undefined,
      2,
      false,
      'closed',
    );
    expect(query).toContain("[System.State] IN ('Resolved')");
    expect(hydrated).toHaveLength(100);
    expect(hydrated[0]).toBe(101);
  }),
);

it.effect('lists all Azure scope keys for hard-delete reconciliation', () =>
  Effect.gen(function* () {
    const registry = makeIssueTrackerRegistry(async () => ({
      status: 200,
      body: '{"workItems":[{"id":1},{"id":3}]}',
    }));
    expect(yield* registry.azure.listKeys('org/project', 'all')).toEqual(['1', '3']);
  }),
);

it.effect('fills each GitHub page with Issues even when the endpoint includes Pull requests', () =>
  Effect.gen(function* () {
    const registry = makeIssueTrackerRegistry(async (request) => {
      if (request.url.endsWith('/user')) return { status: 200, body: '{"login":"me"}' };
      const page = Number(new URL(request.url).searchParams.get('page'));
      return {
        status: 200,
        body: JSON.stringify(
          Array.from({ length: 100 }, (_, index) => {
            const number = (page - 1) * 100 + index + 1;
            return {
              number,
              title: `Item ${number}`,
              state: 'open',
              ...(number <= 20 ? { pull_request: {} } : {}),
            };
          }),
        ),
      };
    });
    const first = yield* registry.github.pollIssues('owner/repo', 'all');
    if (first.unchanged) return expect.unreachable();
    expect(first.issues).toHaveLength(100);
    expect(first.issues[0]?.key).toBe('21');
    expect(first.issues[99]?.key).toBe('120');
    const second = yield* registry.github.pollIssues('owner/repo', 'all', undefined, 2);
    if (second.unchanged) return expect.unreachable();
    expect(second.issues[0]?.key).toBe('121');
  }),
);

it.effect('searches a GitHub milestone by its provider title', () =>
  Effect.gen(function* () {
    let searchUrl = '';
    const registry = makeIssueTrackerRegistry(async (request) => {
      if (request.url.includes('/milestones/7'))
        return { status: 200, body: '{"title":"Launch plan"}' };
      if (request.url.includes('/search/issues')) {
        searchUrl = request.url;
        return { status: 200, body: '{"items":[]}' };
      }
      return { status: 200, body: '{"login":"me"}' };
    });
    yield* registry.github.searchIssues('owner/repo', 'milestone:7', 'bug', 1);
    expect(new URL(searchUrl).searchParams.get('q')).toContain('milestone:"Launch plan"');
  }),
);

it.effect('suspends background sync when a later GitHub page is rate limited', () =>
  Effect.gen(function* () {
    let calls = 0;
    const registry = makeIssueTrackerRegistry(async (request) => {
      calls++;
      if (new URL(request.url).searchParams.get('page') === '1')
        return {
          status: 200,
          body: JSON.stringify(
            Array.from({ length: 100 }, (_, index) => ({ number: index + 1, pull_request: {} })),
          ),
        };
      return { status: 429, body: '{}', headers: { 'retry-after': '120' } };
    });
    const first = yield* Effect.flip(registry.github.pollIssues('owner/repo', 'all'));
    expect(first.reason).toBe('RateLimited');
    const count = calls;
    const second = yield* Effect.flip(registry.github.pollIssues('owner/repo', 'all', 'v1'));
    expect(second.reason).toBe('RateLimited');
    expect(calls).toBe(count);
  }),
);
