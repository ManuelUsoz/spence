import { shell } from 'electron';
import { Context, Effect, Layer, Stream } from 'effect';
import { WorktreesError, WorktreesRpcs } from '../../src/shared/worktrees/worktrees.rpc';
import { layerProjectsLive } from '../projects/projects';
import { layerStoreUserData } from '../store/store';
import { layerBranchOrigins } from '../worktrees/branch-origins';
import { layerWorktrees, Worktrees } from '../worktrees/worktrees';
import { layerSessionsLive } from './sessions';

export class CheckoutFolderOpener extends Context.Service<
  CheckoutFolderOpener,
  (path: string) => Promise<string>
>()('worktrees/CheckoutFolderOpener') {}

/** Unbound: needs `Worktrees`, so a test Device can serve it over its own Sessions. */
export const layerWorktreesHandlersWith = WorktreesRpcs.toLayer({
  'Worktrees.reviewRemoval': ({ projectId, path }) =>
    Worktrees.use((worktrees) => worktrees.reviewRemoval(projectId, path)),
  'Worktrees.remove': ({ projectId, path, revision, deleteBranch }) =>
    Worktrees.use((worktrees) => worktrees.remove(projectId, path, revision, deleteBranch)),
  'Worktrees.listProject': ({ projectId }) =>
    Worktrees.use((worktrees) => worktrees.listProject(projectId)),
  'Worktrees.prune': ({ projectId }) => Worktrees.use((worktrees) => worktrees.prune(projectId)),
  'Worktrees.bindingMissing': ({ sessionId }) =>
    Worktrees.use((worktrees) => worktrees.bindingMissing(sessionId)),
  'Worktrees.openFolder': Effect.fnUntraced(function* ({ projectId, path }) {
    const worktrees = yield* Worktrees;
    const openFolder = yield* CheckoutFolderOpener;
    const checkout = yield* worktrees.resolveCheckoutFolder(projectId, path);
    const detail = yield* Effect.tryPromise({
      try: () => openFolder(checkout),
      catch: (error) =>
        new WorktreesError({
          reason: 'OpenFolderFailed',
          detail: error instanceof Error ? error.message : String(error),
        }),
    });
    if (detail !== '') {
      return yield* new WorktreesError({ reason: 'OpenFolderFailed', detail });
    }
  }),
  'Worktrees.list': ({ sessionId }) => Worktrees.use((worktrees) => worktrees.list(sessionId)),
  'Worktrees.prepareDraft': ({ sessionId, branch, base, prRef }) =>
    Worktrees.use((worktrees) => worktrees.prepareDraft(sessionId, branch, base, prRef)),
  'Worktrees.prepareDraftStream': ({
    sessionId,
    branch,
    base,
    setupCommand,
    prRef,
    recovery,
    copyProjectFiles,
  }) =>
    Stream.unwrap(
      Worktrees.use((worktrees) =>
        Effect.succeed(
          worktrees.prepareDraftStream(sessionId, branch, base, setupCommand, prRef, {
            recovery,
            copyProjectFiles,
          }),
        ),
      ),
    ),
});

export const layerWorktreesHandlers = layerWorktreesHandlersWith.pipe(
  Layer.provide(Layer.succeed(CheckoutFolderOpener, (folder) => shell.openPath(folder))),
  Layer.provide(
    layerWorktrees.pipe(
      Layer.provide(
        Layer.mergeAll(
          layerSessionsLive,
          layerProjectsLive,
          layerBranchOrigins.pipe(Layer.provide(layerStoreUserData)),
        ),
      ),
    ),
  ),
);
