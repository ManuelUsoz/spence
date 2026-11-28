import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { ProjectId } from '../../src/shared/projects/projects.rpc';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import { bindingState } from './binding-state';

describe('binding availability', () => {
  it.effect('keeps a binding readable when its scope disappears', () =>
    Effect.gen(function* () {
      const project = {
        id: ProjectId.make('p'),
        name: 'P',
        path: '/p',
        addedAt: 0,
        lastUsedAt: 0,
        folderMissing: false,
        settings: {
          issueTracker: {
            kind: 'github-issues' as const,
            canonicalPath: 'owner/repo',
            scope: { opaque: 'label:gone', label: 'Gone' },
          },
        },
      };
      expect(
        (yield* bindingState(
          project,
          Effect.void,
          Effect.succeed([{ opaque: 'all', label: 'Entire project' }]),
        )).status,
      ).toBe('scope-missing');
      expect(
        (yield* bindingState(
          project,
          Effect.fail(new IssueTrackerError({ reason: 'NotAuthenticated', detail: 'Connect' })),
          Effect.succeed([]),
        )).status,
      ).toBe('disconnected');
      expect(
        (yield* bindingState(
          project,
          Effect.void,
          Effect.fail(new IssueTrackerError({ reason: 'NetworkUnavailable', detail: 'Offline' })),
        )).status,
      ).toBe('offline');
      expect(
        (yield* bindingState(
          project,
          Effect.void,
          Effect.fail(new IssueTrackerError({ reason: 'RateLimited', detail: 'Throttled' })),
        )).status,
      ).toBe('rate-limited');
    }),
  );
});
