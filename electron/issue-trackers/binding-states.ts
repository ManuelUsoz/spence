import { Context, Effect, Layer, PubSub, Stream } from 'effect';
import type { ProjectIssuesState } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { Projects } from '../projects/projects';
import { bindingState } from './binding-state';
import { TrackerAuth } from './tracker-auth';
import { runIssueWorker } from './worker-client';
import { BindingEvents } from './binding-events';

export class BindingStates extends Context.Service<
  BindingStates,
  {
    readonly changes: Stream.Stream<ProjectIssuesState>;
    readonly changed: Effect.Effect<void>;
  }
>()('issue-trackers/BindingStates') {}

export const layerBindingStates = Layer.effect(
  BindingStates,
  Effect.gen(function* () {
    const projects = yield* Projects;
    const auth = yield* TrackerAuth;
    const hub = yield* BindingEvents;
    const snapshot = Effect.gen(function* () {
      const all = yield* projects.list;
      return yield* Effect.forEach(all, (project) => {
        const binding = project.settings.issueTracker;
        const credential =
          binding === undefined
            ? Effect.void
            : auth.withToken(
                binding.kind === 'github-issues' ? 'github' : 'azure-devops',
                () => Effect.void,
              );
        const scopes =
          binding === undefined
            ? Effect.succeed([])
            : (binding.kind === 'github-issues'
                ? runIssueWorker(auth, {
                    kind: 'checkGitHubIssues',
                    path: binding.canonicalPath,
                  }).pipe(Effect.asVoid)
                : Effect.void
              ).pipe(
                Effect.flatMap(() =>
                  runIssueWorker(auth, {
                    kind: 'discoverScopes',
                    tracker: binding.kind,
                    path: binding.canonicalPath,
                  }),
                ),
                Effect.map((value) =>
                  Array.isArray(value)
                    ? value.filter(
                        (item): item is { opaque: string; label: string } => 'opaque' in item,
                      )
                    : [],
                ),
              );
        return bindingState(project, credential, scopes);
      });
    });
    const changes = Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(hub);
        const initial = yield* snapshot;
        return Stream.concat(
          Stream.fromIterable(initial),
          Stream.fromSubscription(subscription).pipe(
            Stream.mapEffect(() => snapshot),
            Stream.flatMap(Stream.fromIterable),
          ),
        );
      }),
    );
    return { changes, changed: PubSub.publish(hub, undefined).pipe(Effect.asVoid) };
  }),
);
