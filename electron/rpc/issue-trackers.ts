import { getIssue, listIssues } from '../issue-trackers/issue-reads';
import { Effect, Layer, Stream } from 'effect';
import { IssueTrackersRpcs } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { TrackerAuth } from '../issue-trackers/tracker-auth';
import { layerTrackerAuthMain } from '../issue-trackers/tracker-auth-main';
import { invalidateIssueWorkers, runIssueWorker } from '../issue-trackers/worker-client';
import { layerStoreUserData } from '../store/store';
import { Projects, layerProjectsLive } from '../projects/projects';
import { Sessions } from '../sessions/sessions';
import { layerSessionsLive } from './sessions';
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
export const layerIssueTrackersHandlers = IssueTrackersRpcs.toLayer({
  'IssueTrackers.listIssues': (input) => listIssues(input),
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
