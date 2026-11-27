import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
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
