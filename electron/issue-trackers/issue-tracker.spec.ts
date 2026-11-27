import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { makeIssueTrackerRegistry } from './issue-tracker';

describe('IssueTrackerRegistry', () => {
  it.effect('normalizes a GitHub permission failure without changing host authentication', () =>
    Effect.gen(function* () {
      const registry = makeIssueTrackerRegistry(async () => ({ status: 403, body: '{}' }));
      expect(yield* Effect.flip(registry.github.checkIssues('owner/repo'))).toMatchObject({
        reason: 'Forbidden',
        detail: expect.stringContaining('Issues: read'),
      });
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
