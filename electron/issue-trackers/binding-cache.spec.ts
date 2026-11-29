import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { IssueKey } from '../../src/shared/issue-trackers/issue-key';
import { Projects } from '../projects/projects';
import { Sessions } from '../sessions/sessions';
import { withSessionsCustom } from '../sessions/sessions-spec-fakes';
import { Store } from '../store/store';
import {
  readCachedDetail,
  readCachedDetailFetchedAt,
  readCachedSummaries,
  saveCachedDetail,
  saveCachedSummaries,
} from './binding-cache';

const binding = {
  kind: 'azure-boards' as const,
  canonicalPath: 'org/project',
  scope: { opaque: 'all', label: 'Entire project' },
};
const summary = (number: number) => ({
  key: IssueKey.make(String(number)),
  title: `Issue ${number}`,
  type: 'Bug',
  state: 'Active',
  isClosed: false,
  assignedToMe: false,
  labels: [],
  assignees: [],
  author: '',
  updatedAt: new Date(number * 1000).toISOString(),
  commentCount: 0,
  url: '',
});

describe('shared issue cache', () => {
  it.live(
    'survives restart, retains draft details, and evicts after the last Project releases the binding',
    () =>
      Effect.acquireUseRelease(
        Effect.promise(() => mkdtemp(path.join(tmpdir(), 'spence-issue-cache-'))),
        (root) =>
          Effect.gen(function* () {
            let secondId = '';
            yield* withSessionsCustom({ storeRoot: root }, (firstId) =>
              Effect.gen(function* () {
                const projects = yield* Projects;
                const sessions = yield* Sessions;
                const store = yield* Store;
                const second = yield* projects.addFolder('/another-project');
                secondId = second.id;
                yield* projects.setSettings(firstId, { issueTracker: binding });
                yield* projects.setSettings(second.id, { issueTracker: binding });
                const draft = yield* sessions.create(firstId);
                yield* sessions.setComposer(draft, {
                  text: '',
                  images: [],
                  issues: [{ projectId: firstId, key: IssueKey.make('1'), title: 'Issue 1' }],
                });
                const pinned = new Set((yield* sessions.issueDraftRefs).map((ref) => ref.key));
                yield* saveCachedSummaries(
                  store,
                  binding,
                  Array.from({ length: 201 }, (_, index) => summary(index + 1)),
                  '["all",false]',
                  false,
                );
                for (let index = 1; index <= 31; index++)
                  yield* saveCachedDetail(
                    store,
                    binding,
                    { ...summary(index), body: `Body ${index}`, comments: [], linked: [] },
                    pinned,
                  );
                yield* projects.remove(firstId);
              }),
            );
            yield* withSessionsCustom({ storeRoot: root }, () =>
              Effect.gen(function* () {
                const projects = yield* Projects;
                const store = yield* Store;
                const cached = yield* readCachedSummaries(store, binding, '["all",false]');
                expect(cached).toHaveLength(200);
                expect(cached[0]?.key).toBe('201');
                expect((yield* readCachedDetail(store, binding, IssueKey.make('1')))?.body).toBe(
                  'Body 1',
                );
                expect(yield* readCachedDetail(store, binding, IssueKey.make('2'))).toBeNull();
                expect(
                  yield* readCachedDetailFetchedAt(store, binding, IssueKey.make('1')),
                ).toBeGreaterThan(0);
                expect(
                  yield* readCachedDetailFetchedAt(store, binding, IssueKey.make('2')),
                ).toBeUndefined();
                const project = (yield* projects.list).find((entry) => entry.id === secondId);
                if (project === undefined) return expect.unreachable();
                yield* projects.remove(project.id);
                expect(yield* readCachedSummaries(store, binding)).toEqual([]);
                expect(yield* readCachedDetail(store, binding, IssueKey.make('1'))).toBeNull();
              }),
            );
          }),
        (root) => Effect.promise(() => rm(root, { recursive: true, force: true })),
      ),
    30000,
  );
});
