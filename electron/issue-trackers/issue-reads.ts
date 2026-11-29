import { Clock, Effect } from 'effect';
import type { IssueSummary } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import type { IssueKey } from '../../src/shared/issue-trackers/issue-key';
import type { ProjectId } from '../../src/shared/projects/projects.rpc';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import { TrackerAuth } from './tracker-auth';
import { runIssueWorker } from './worker-client';
import { Store } from '../store/store';
import {
  readCachedDetail,
  bindingCacheDirectory,
  readCachedAt,
  readCachedSummaries,
  reconcileCachedSummaries,
  saveCachedDetail,
  saveCachedSummaries,
} from './binding-cache';
import { Projects } from '../projects/projects';
import { Sessions } from '../sessions/sessions';

export const getIssue = Effect.fnUntraced(function* ({
  projectId,
  key,
  cacheOnly,
  sessionOnly,
  requireInScope,
}: {
  projectId: ProjectId;
  key: IssueKey;
  cacheOnly?: boolean;
  sessionOnly?: boolean;
  requireInScope?: boolean;
}) {
  const project = yield* Projects.use((projects) => projects.check(projectId)).pipe(
    Effect.mapError((error) => new IssueTrackerError({ reason: 'NotFound', detail: error.detail })),
  );
  const binding = project.settings.issueTracker;
  if (binding === undefined)
    return yield* new IssueTrackerError({
      reason: 'TrackerUnavailable',
      detail: 'Configure an issue tracker for this project.',
    });
  const store = yield* Store;
  if (cacheOnly === true) {
    const cached = yield* readCachedDetail(store, binding, key);
    if (cached === null)
      return yield* new IssueTrackerError({
        reason: 'NotFound',
        detail: 'Not available offline.',
      });
    return cached;
  }
  const result = yield* TrackerAuth.use((auth) =>
    runIssueWorker(auth, {
      kind: 'getIssue',
      tracker: binding.kind,
      path: binding.canonicalPath,
      key,
    }),
  );
  if (
    result === null ||
    result === undefined ||
    Array.isArray(result) ||
    typeof result !== 'object' ||
    !('linked' in result)
  )
    return yield* new IssueTrackerError({
      reason: 'TrackerError',
      detail: 'Invalid issue detail.',
    });
  if (requireInScope === true && binding.scope.opaque !== 'all') {
    const scopes = yield* TrackerAuth.use((auth) =>
      runIssueWorker(auth, {
        kind: 'discoverScopes',
        tracker: binding.kind,
        path: binding.canonicalPath,
      }),
    );
    const scopeExists =
      Array.isArray(scopes) &&
      scopes.some(
        (scope) =>
          typeof scope === 'object' &&
          scope !== null &&
          'opaque' in scope &&
          scope.opaque === binding.scope.opaque,
      );
    let contained = scopeExists;
    if (contained && binding.kind === 'github-issues') {
      if (binding.scope.opaque.startsWith('label:'))
        contained = result.labels.includes(binding.scope.opaque.slice(6));
      else if (binding.scope.opaque.startsWith('milestone:'))
        contained = String(result.milestoneNumber ?? '') === binding.scope.opaque.slice(10);
    } else if (contained && binding.kind === 'azure-boards') {
      const keys = yield* TrackerAuth.use((auth) =>
        runIssueWorker(auth, {
          kind: 'listAzureKeys',
          path: binding.canonicalPath,
          scope: binding.scope.opaque,
        }),
      );
      contained = Array.isArray(keys) && keys.some((item) => item === key);
    }
    if (!contained)
      return yield* new IssueTrackerError({
        reason: 'NotFound',
        detail: 'Issue is no longer in the tracker scope.',
      });
  }
  if (sessionOnly === true) return result;
  const projects = yield* Projects.use((projects) => projects.list);
  const refs = yield* Sessions.use((sessions) => sessions.issueDraftRefs);
  const sharedProjects = new Set(
    projects
      .filter(
        (candidate) =>
          candidate.settings.issueTracker !== undefined &&
          bindingCacheDirectory(candidate.settings.issueTracker) === bindingCacheDirectory(binding),
      )
      .map((candidate) => candidate.id),
  );
  const pinned = new Set(
    refs.filter((ref) => sharedProjects.has(ref.projectId)).map((ref) => ref.key),
  );
  yield* saveCachedDetail(store, binding, result, pinned);
  return result;
});

export const listIssues = Effect.fnUntraced(function* ({
  projectId,
  background,
  cacheOnly,
  query,
  page,
  state,
  assignedOnly,
  reconcile,
}) {
  const project = yield* Projects.use((projects) => projects.check(projectId)).pipe(
    Effect.mapError((error) => new IssueTrackerError({ reason: 'NotFound', detail: error.detail })),
  );
  const binding = project.settings.issueTracker;
  if (binding === undefined)
    return yield* new IssueTrackerError({
      reason: 'TrackerUnavailable',
      detail: 'Configure an issue tracker for this project.',
    });
  const store = yield* Store;
  const filterKey = JSON.stringify([state ?? 'all', assignedOnly ?? false]);
  if (cacheOnly === true) return yield* readCachedSummaries(store, binding, filterKey);
  const result = yield* TrackerAuth.use((auth) =>
    runIssueWorker(auth, {
      kind: 'listIssues',
      tracker: binding.kind,
      path: binding.canonicalPath,
      scope: binding.scope.opaque,
      ...(background === undefined ? {} : { background }),
      ...(query === undefined ? {} : { query }),
      ...(page === undefined ? {} : { page }),
      ...(state === undefined ? {} : { state }),
      ...(assignedOnly === undefined ? {} : { assignedOnly }),
    }),
  );
  if (!Array.isArray(result))
    return yield* new IssueTrackerError({
      reason: 'TrackerError',
      detail: 'Invalid issue list.',
    });
  const summaries = result.filter(
    (item): item is IssueSummary => typeof item === 'object' && 'isClosed' in item,
  );
  if (
    binding.kind === 'azure-boards' &&
    query === undefined &&
    (page === undefined || page === 1) &&
    background !== true
  ) {
    const cachedAt = yield* readCachedAt(store, binding);
    const now = yield* Clock.currentTimeMillis;
    if (reconcile === true || (cachedAt !== undefined && now - cachedAt > 3_600_000)) {
      const keys = yield* TrackerAuth.use((auth) =>
        runIssueWorker(auth, {
          kind: 'listAzureKeys',
          path: binding.canonicalPath,
          scope: binding.scope.opaque,
        }),
      );
      if (Array.isArray(keys) && keys.every((key) => typeof key === 'string'))
        yield* reconcileCachedSummaries(store, binding, keys);
    }
  }
  if (query === undefined)
    yield* saveCachedSummaries(store, binding, summaries, filterKey, (page ?? 1) > 1);
  return summaries;
});
