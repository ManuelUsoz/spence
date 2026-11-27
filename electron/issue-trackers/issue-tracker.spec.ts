import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { makeIssueTrackerRegistry } from './issue-tracker';

describe('IssueTrackerRegistry', () => {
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
