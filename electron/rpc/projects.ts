import { Effect, Layer, Option } from 'effect';
import {
  ProjectPickerRpcs,
  ProjectsOnDeviceRpcs,
  type ProjectId,
} from '../../src/shared/projects/projects.rpc';
import { PullRequestsService } from '../git-hosts/pull-requests-service';
import { layerProjectsLive, Projects } from '../projects/projects';
import { Sessions } from '../sessions/sessions';
import { layerSessionsLive } from './sessions';
import { layerBindingEvents, notifyBindingEvents } from '../issue-trackers/binding-events';

/** Unbound: needs `Projects` and `Sessions`, so a test Device can serve it over its own Store. */
export const layerProjectsHandlersWith = ProjectsOnDeviceRpcs.toLayer({
  'Projects.list': () => Projects.use((projects) => projects.list),
  'Projects.addFolder': ({ path }) =>
    Projects.use((projects) => projects.addFolder(path)).pipe(
      Effect.tap(() => notifyBindingEvents),
    ),
  'Projects.rename': ({ id, name }) => Projects.use((projects) => projects.rename(id, name)),
  'Projects.remove': Effect.fnUntraced(function* ({ id }: { readonly id: ProjectId }) {
    const projects = yield* Projects;
    const sessions = yield* Sessions;
    yield* projects.remove(id);
    yield* notifyBindingEvents;
    yield* sessions.cancelProject(id);
    const pr = yield* Effect.serviceOption(PullRequestsService);
    if (Option.isSome(pr)) {
      yield* pr.value.evictProject(id);
    }
  }),
  'Projects.locateFolder': ({ id, path }) =>
    Projects.use((projects) => projects.locateFolder(id, path)),
  'Projects.check': ({ id }) => Projects.use((projects) => projects.check(id)),
  'Projects.setSettings': ({ id, patch }) =>
    Projects.use((projects) => projects.setSettings(id, patch)),
  'Projects.createCustomGroup': ({ id, name }) =>
    Projects.use((projects) => projects.createCustomGroup(id, name)),
  'Projects.renameCustomGroup': ({ id, groupId, name }) =>
    Projects.use((projects) => projects.renameCustomGroup(id, groupId, name)),
  'Projects.deleteCustomGroup': ({ id, groupId }) =>
    Projects.use((projects) => projects.deleteCustomGroup(id, groupId)),
  'Projects.reorderCustomGroups': ({ id, groupIds }) =>
    Projects.use((projects) => projects.reorderCustomGroups(id, groupIds)),
});

export const layerProjectsHandlers = layerProjectsHandlersWith.pipe(
  Layer.provide(Layer.mergeAll(layerProjectsLive, layerSessionsLive, layerBindingEvents)),
);

/** The native folder picker: the Local window only, never served to a Paired device. */
export const layerProjectPickerHandlers = ProjectPickerRpcs.toLayer({
  'Projects.add': () =>
    Projects.use((projects) => projects.add).pipe(Effect.tap(() => notifyBindingEvents)),
  'Projects.locate': ({ id }) => Projects.use((projects) => projects.locate(id)),
}).pipe(Layer.provide(Layer.mergeAll(layerProjectsLive, layerBindingEvents)));
