import { Effect, Layer, Stream } from 'effect';
import { IssueTrackersRpcs } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import type { IssueSummary } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { layerSecretStorageLive } from '../devices/secret-storage-electron';
import { layerTrackerAuth, TrackerAuth } from '../issue-trackers/tracker-auth';
import { runIssueWorker } from '../issue-trackers/worker-client';
import { layerStoreUserData } from '../store/store';
import { layerHostAuthMain } from './pull-requests';
import { Projects, layerProjectsLive } from '../projects/projects';
import { Sessions } from '../sessions/sessions';
import { layerSessionsLive } from './sessions';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import { runGit } from '../git-hosts/git-exec';
import { BindingStates, layerBindingStates } from '../issue-trackers/binding-states';
import { layerBindingEvents } from '../issue-trackers/binding-events';

export const layerTrackerAuthMain = layerTrackerAuth.pipe(
  Layer.provide(Layer.mergeAll(layerStoreUserData, layerSecretStorageLive, layerHostAuthMain)),
);
const layerBindingStatesMain = layerBindingStates.pipe(
  Layer.provide(Layer.mergeAll(layerProjectsLive, layerTrackerAuthMain, layerBindingEvents)),
);
export const layerIssueTrackersHandlers = IssueTrackersRpcs.toLayer({
  'IssueTrackers.listIssues': Effect.fnUntraced(function* ({ projectId }) {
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
    const result = yield* TrackerAuth.use((auth) =>
      runIssueWorker(auth, {
        kind: 'listIssues',
        tracker: binding.kind,
        path: binding.canonicalPath,
        scope: binding.scope.opaque,
      }),
    );
    if (!Array.isArray(result))
      return yield* new IssueTrackerError({
        reason: 'TrackerError',
        detail: 'Invalid issue list.',
      });
    return result.filter((item): item is IssueSummary => 'isClosed' in item);
  }),
  'IssueTrackers.getIssue': Effect.fnUntraced(function* ({ projectId, key }) {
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
    const result = yield* TrackerAuth.use((auth) =>
      runIssueWorker(auth, {
        kind: 'getIssue',
        tracker: binding.kind,
        path: binding.canonicalPath,
        key,
      }),
    );
    if (result === null || result === undefined || Array.isArray(result) || !('body' in result))
      return yield* new IssueTrackerError({
        reason: 'TrackerError',
        detail: 'Invalid issue detail.',
      });
    return result;
  }),
  'IssueTrackers.changes': () =>
    Stream.unwrap(BindingStates.use((states) => Effect.succeed(states.changes))),
  'IssueTrackers.getAccount': () => TrackerAuth.use((auth) => auth.getAzureState),
  'IssueTrackers.connectAzure': ({ token, persistMode }) =>
    TrackerAuth.use((auth) => auth.connectAzure(token, persistMode)).pipe(
      Effect.tap(() => BindingStates.use((states) => states.changed)),
    ),
  'IssueTrackers.verifyAzure': () =>
    TrackerAuth.use((auth) =>
      runIssueWorker(auth, { kind: 'verifyAzure' }).pipe(Effect.asVoid),
    ).pipe(Effect.ensuring(BindingStates.use((states) => states.changed))),
  'IssueTrackers.disconnectAzure': () =>
    TrackerAuth.use((auth) => auth.disconnectAzure).pipe(
      Effect.tap(() => BindingStates.use((states) => states.changed)),
    ),
  'IssueTrackers.discoverScopes': ({ kind, path }) =>
    TrackerAuth.use((auth) =>
      runIssueWorker(auth, { kind: 'discoverScopes', tracker: kind, path }).pipe(
        Effect.map((scopes) =>
          Array.isArray(scopes)
            ? scopes.filter((item): item is { opaque: string; label: string } => 'opaque' in item)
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
                  'canonicalPath' in item,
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
    return result !== null && result !== undefined && !Array.isArray(result) && 'kind' in result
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
    ),
  ),
);
