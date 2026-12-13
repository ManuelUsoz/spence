import { Layer, Stream } from 'effect';
import { TerminalsRpcs } from '../../src/shared/terminals/terminals.rpc';
import { layerMergedPathMain } from '../agents/e2e-agent';
import { layerPathSources } from '../agents/merged-path';
import { layerProjectsLive } from '../projects/projects';
import { layerTerminals, Terminals } from '../terminals/terminals';

/** Memoized live `Terminals` layer shared between `TerminalsRpcs` and `Sessions` context snapshots. */
export const layerTerminalsLive = layerTerminals.pipe(
  Layer.provide(
    Layer.mergeAll(layerProjectsLive, layerMergedPathMain.pipe(Layer.provide(layerPathSources))),
  ),
);

/** Thin: every call delegates to the `Terminals` service, which lives as long as the app runtime. */
export const layerTerminalsHandlers = TerminalsRpcs.toLayer({
  'Terminals.list': ({ projectId }) => Terminals.use((t) => t.list(projectId)),
  'Terminals.create': ({ projectId, cols, rows }) =>
    Terminals.use((t) => t.create(projectId, cols, rows)),
  'Terminals.write': ({ id, data }) => Terminals.use((t) => t.write(id, data)),
  'Terminals.resize': ({ id, cols, rows }) => Terminals.use((t) => t.resize(id, cols, rows)),
  'Terminals.kill': ({ id }) => Terminals.use((t) => t.kill(id)),
  'Terminals.output': ({ id }) => Terminals.useSync((t) => t.output(id)).pipe(Stream.unwrap),
}).pipe(Layer.provide(layerTerminalsLive));
