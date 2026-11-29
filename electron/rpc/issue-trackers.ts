import { Clock, Effect, Layer, Stream } from 'effect';
import { IssueTrackersRpcs } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import type { IssueSummary } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { TrackerAuth } from '../issue-trackers/tracker-auth';
import { layerTrackerAuthMain } from '../issue-trackers/tracker-auth-main';
import { invalidateIssueWorkers, runIssueWorker } from '../issue-trackers/worker-client';
import { layerStoreUserData, Store } from '../store/store';
import {
  readCachedDetail,
  bindingCacheDirectory,
  readCachedAt,
  readCachedSummaries,
  reconcileCachedSummaries,
  saveCachedDetail,
  saveCachedSummaries,
} from '../issue-trackers/binding-cache';
import { Projects, layerProjectsLive } from '../projects/projects';
import { Sessions } from '../sessions/sessions';
import { layerSessionsLive } from './sessions';
import type { IssueKey } from '../../src/shared/issue-trackers/issue-key';
import type { ProjectId } from '../../src/shared/projects/projects.rpc';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import { runGit } from '../git-hosts/git-exec';
import { BindingStates, layerBindingStates } from '../issue-trackers/binding-states';
import { layerBindingEvents } from '../issue-trackers/binding-events';

export { layerTrackerAuthMain } from '../issue-trackers/tracker-auth-main';
const layerBindingStatesMain = layerBindingStates.pipe(
  Layer.provide(
    Layer.mergeAll(layerProjectsLive, layerTrackerAuthMain, layerBindingEvents, layerStoreUserData),
  ),
);
const getIssue = Effect.fnUntraced(function* ({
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

export const layerIssueTrackersHandlers = IssueTrackersRpcs.toLayer({
  'IssueTrackers.listIssues': Effect.fnUntraced(function* ({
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
      Effect.mapError(
        (error) => new IssueTrackerError({ reason: 'NotFound', detail: error.detail }),
      ),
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
      yield* saveCachedSummaries(
        store,
        binding,
        summaries,
        filterKey,
        (page ?? 1) > 1 || background === true,
      );
    return summaries;
  }),
  'IssueTrackers.getIssue': (input) => getIssue(input),
  'IssueTrackers.lookupByKey': ({ projectId, key }) =>
    getIssue({ projectId, key, sessionOnly: true }),
  'IssueTrackers.changes': ({ projectId }) =>
    Stream.unwrap(BindingStates.use((states) => Effect.succeed(states.changes(projectId)))),
  'IssueTrackers.getAccount': () => TrackerAuth.use((auth) => auth.getAzureState),
  'IssueTrackers.connectAzure': ({ token, persistMode }) =>
    TrackerAuth.use((auth) => auth.connectAzure(token, persistMode)).pipe(
      Effect.tap(() => Effect.sync(invalidateIssueWorkers)),
      Effect.tap(() => BindingStates.use((states) => states.changed)),
    ),
  'IssueTrackers.verifyAzure': () =>
    TrackerAuth.use((auth) =>
      runIssueWorker(auth, { kind: 'verifyAzure' }).pipe(Effect.asVoid),
    ).pipe(Effect.ensuring(BindingStates.use((states) => states.changed))),
  'IssueTrackers.disconnectAzure': () =>
    TrackerAuth.use((auth) => auth.disconnectAzure).pipe(
      Effect.tap(() => Effect.sync(invalidateIssueWorkers)),
      Effect.tap(() => BindingStates.use((states) => states.changed)),
    ),
  'IssueTrackers.discoverScopes': ({ kind, path }) =>
    TrackerAuth.use((auth) =>
      runIssueWorker(auth, { kind: 'discoverScopes', tracker: kind, path }).pipe(
        Effect.map((scopes) =>
          Array.isArray(scopes)
            ? scopes.filter(
                (item): item is { opaque: string; label: string } =>
                  typeof item === 'object' && 'opaque' in item,
              )
            : [],
        ),
      ),
    ),
  'IssueTrackers.discoverProjects': ({ kind, organization }) =>
    TrackerAuth.use((auth) =>
      runIssueWorker(auth, { kind: 'discoverProjects', tracker: kind, organization }).pipe(
        Effect.map((projects) =>
          Array.isArray(projects)
            ? projects.filter(
                (item): item is { kind: 'github-issues' | 'azure-boards'; canonicalPath: string } =>
                  typeof item === 'object' && 'canonicalPath' in item,
              )
            : [],
        ),
      ),
    ),
  'IssueTrackers.suggestBinding': Effect.fnUntraced(function* ({ projectId }) {
    const project = yield* Projects.use((projects) => projects.check(projectId)).pipe(
      Effect.mapError(
        (error) => new IssueTrackerError({ reason: 'NotFound', detail: error.detail }),
      ),
    );
    const output = (yield* runGit(project.path, ['remote', '-v'])) ?? '';
    const remotes = output
      .split('\n')
      .filter((line) => line.includes('(fetch)'))
      .map((line) => line.trim().split(/\s+/)[1])
      .filter((value): value is string => value !== undefined);
    const result = yield* TrackerAuth.use((auth) =>
      runIssueWorker(auth, { kind: 'parseRemotes', remotes }),
    );
    return result !== null &&
      result !== undefined &&
      !Array.isArray(result) &&
      typeof result === 'object' &&
      'kind' in result
      ? result
      : null;
  }),
  'IssueTrackers.getBindingImpact': ({ projectId }) =>
    Sessions.use((sessions) => sessions.getBindingImpact(projectId)),
  'IssueTrackers.setBinding': Effect.fnUntraced(function* ({ projectId, binding }) {
    if (!binding.canonicalPath.trim() || !binding.scope.opaque || !binding.scope.label)
      return yield* new IssueTrackerError({
        reason: 'TrackerError',
        detail: 'Choose a tracker project and scope.',
      });
    const projects = yield* Projects;
    const sessions = yield* Sessions;
    const project = yield* projects
      .check(projectId)
      .pipe(
        Effect.mapError(
          (error) => new IssueTrackerError({ reason: 'NotFound', detail: error.detail }),
        ),
      );
    const old = project.settings.issueTracker;
    yield* projects
      .setSettings(projectId, { issueTracker: binding })
      .pipe(
        Effect.mapError(
          (error) => new IssueTrackerError({ reason: 'NotFound', detail: error.detail }),
        ),
      );
    if (
      old !== undefined &&
      (old.kind !== binding.kind ||
        old.canonicalPath !== binding.canonicalPath ||
        old.scope.opaque !== binding.scope.opaque)
    )
      yield* sessions.clearIssueAttachments(projectId);
    yield* BindingStates.use((states) => states.changed);
  }),
  'IssueTrackers.clearBinding': Effect.fnUntraced(function* ({ projectId }) {
    const projects = yield* Projects;
    const sessions = yield* Sessions;
    yield* projects
      .setSettings(projectId, { issueTracker: null })
      .pipe(
        Effect.mapError(
          (error) => new IssueTrackerError({ reason: 'NotFound', detail: error.detail }),
        ),
      );
    yield* sessions.clearIssueAttachments(projectId);
    yield* BindingStates.use((states) => states.changed);
  }),
}).pipe(
  Layer.provide(
    Layer.mergeAll(
      layerTrackerAuthMain,
      layerProjectsLive,
      layerSessionsLive,
      layerBindingStatesMain,
      layerStoreUserData,
    ),
  ),
);
