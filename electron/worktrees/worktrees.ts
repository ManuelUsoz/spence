import path from 'node:path';
import { Context, Effect, Layer, Option, Queue, Stream } from 'effect';
import type { ProjectId } from '../../src/shared/projects/projects.rpc';
import type { SessionId } from '../../src/shared/sessions/sessions.rpc';
import { toWireDefect } from '../../src/shared/rpc/wire-error';
import {
  WorktreesError,
  type PrepareDraftResult,
  type ProjectWorktreesResult,
  type PullRequestWorktreeRef,
  type WorktreePrepEvent,
  type WorktreePrepStep,
  type WorktreePrepResult,
  type WorktreeSetupRecovery,
  type WorktreeEntry,
  type WorktreeRemovalReview,
  type WorktreeRemovalResult,
  type WorktreeSession,
  type WorktreesResult,
} from '../../src/shared/worktrees/worktrees.rpc';
import { folderKey } from '../projects/folder-key';
import { copyProjectFiles } from '../projects/project-files';
import { Projects } from '../projects/projects';
import { Sessions } from '../sessions/sessions';
import { isDirectory, realPathOrNull } from '../source-control/git-exec';
import type { WorkerCapabilityFailure } from '../source-control/worker-protocol';
import { BranchOrigins } from './branch-origins';
import { reserveRemoval, containsCheckoutFolder, reservePreparation } from './checkout-reservation';
import { hashRemoval, removeCheckout, reviewCheckout } from './remove-worktree';
import { checkoutDirectoryMissing } from './checkout-directory';
import { detectProjectSetupCommand, runWorktreeSetupCommand } from './worktree-setup';
import {
  createWorktree,
  createWorktreeFromPullRequest,
  listWorktrees,
  pruneWorktrees,
  readWorktreeStatus,
} from './worktrees-core';

export interface WorktreesShape {
  readonly listProject: (id: ProjectId) => Effect.Effect<ProjectWorktreesResult, WorktreesError>;
  readonly reviewRemoval: (
    id: ProjectId,
    folder: string,
  ) => Effect.Effect<WorktreeRemovalReview, WorktreesError>;
  readonly remove: (
    id: ProjectId,
    folder: string,
    revision: string,
    deleteBranch: boolean,
  ) => Effect.Effect<WorktreeRemovalResult, WorktreesError>;
  readonly prune: (id: ProjectId) => Effect.Effect<void, WorktreesError>;
  readonly bindingMissing: (id: SessionId) => Effect.Effect<boolean, WorktreesError>;
  readonly resolveCheckoutFolder: (
    id: ProjectId,
    folder: string,
  ) => Effect.Effect<string, WorktreesError>;
  readonly list: (id: SessionId) => Effect.Effect<WorktreesResult, WorktreesError>;
  readonly prepareDraft: (
    id: SessionId,
    branch: string,
    base: string | undefined,
    prRef?: PullRequestWorktreeRef,
  ) => Effect.Effect<PrepareDraftResult, WorktreesError>;
  readonly prepareDraftStream: (
    id: SessionId,
    branch: string,
    base: string | undefined,
    setupCommand?: string | null,
    prRef?: PullRequestWorktreeRef,
    options?: {
      readonly recovery?: WorktreeSetupRecovery | undefined;
      readonly copyProjectFiles?: boolean | undefined;
    },
  ) => Stream.Stream<WorktreePrepEvent, WorktreesError>;
}

export class Worktrees extends Context.Service<Worktrees, WorktreesShape>()(
  'worktrees/Worktrees',
) {}

const GIT = 'git';
const pathEnv = (): string => process.env['PATH'] ?? process.env['Path'] ?? '';

const unavailable = (failure: WorkerCapabilityFailure) => ({
  _tag: 'Unavailable' as const,
  reason: failure._tag,
  detail: failure.detail,
});

const checkoutKey = async (folder: string): Promise<string> => {
  const resolved = (await realPathOrNull(folder)) ?? path.resolve(folder);
  return folderKey(resolved, process.platform);
};

export const layerWorktrees = Layer.effect(
  Worktrees,
  Effect.gen(function* () {
    const sessions = yield* Sessions;
    const projects = Option.getOrUndefined(yield* Effect.serviceOption(Projects));
    const branchOrigins = Option.getOrUndefined(yield* Effect.serviceOption(BranchOrigins));
    const notFound = (id: SessionId) =>
      new WorktreesError({ reason: 'SessionNotFound', detail: `No Session ${id}.` });
    const folderOf = (id: SessionId) =>
      sessions.folderOf(id).pipe(Effect.mapError(() => notFound(id)));
    const run = <A>(work: () => Promise<A>) => toWireDefect(Effect.tryPromise(work));

    const configuredProject = Effect.fnUntraced(function* (folder: string, primaryPath?: string) {
      if (projects === undefined) return undefined;
      const listed = yield* projects.list;
      const folderNorm = folderKey(folder, process.platform);
      return (
        listed.find((project) => folderKey(project.path, process.platform) === folderNorm) ??
        (primaryPath === undefined
          ? undefined
          : listed.find(
              (project) =>
                folderKey(project.path, process.platform) ===
                folderKey(primaryPath, process.platform),
            ))
      );
    });

    const list: WorktreesShape['list'] = (id) =>
      folderOf(id).pipe(
        Effect.flatMap((folder) =>
          run(() => listWorktrees(folder, GIT, pathEnv())).pipe(
            Effect.map((result) => ({ folder, result })),
          ),
        ),
        Effect.flatMap(({ folder, result }): Effect.Effect<WorktreesResult, WorktreesError> =>
          result._tag === 'Available'
            ? Effect.all({
                canSelect: sessions.isDraft(id).pipe(Effect.mapError(() => notFound(id))),
                project: configuredProject(
                  folder,
                  result.entries.find((entry) => entry.isPrimary)?.path,
                ),
              }).pipe(
                Effect.flatMap(
                  Effect.fnUntraced(function* ({
                    canSelect,
                    project,
                  }): Effect.fn.Return<WorktreesResult> {
                    const setupCommand =
                      project?.settings.worktreeSetupCommand ??
                      (yield* Effect.promise(() => detectProjectSetupCommand(folder)));
                    return {
                      _tag: 'Available',
                      entries: result.entries.map(({ head: _head, ...entry }) => entry),
                      canSelect,
                      setupCommand,
                      hasProjectFiles: (project?.settings.worktreeFiles?.length ?? 0) > 0,
                    };
                  }),
                ),
              )
            : Effect.succeed(unavailable(result)),
        ),
      );

    const projectFor = Effect.fnUntraced(function* (id: ProjectId) {
      const project = yield* projects
        ?.check(id)
        .pipe(Effect.catchTag('ProjectsError', () => Effect.succeed(undefined))) ??
        Effect.succeed(undefined);
      if (project === undefined) {
        return yield* new WorktreesError({ reason: 'ProjectNotFound', detail: id });
      }
      return project;
    });

    const discoveryFolder = Effect.fnUntraced(function* (project: {
      id: ProjectId;
      path: string;
      folderMissing: boolean;
    }) {
      if (!project.folderMissing || projects === undefined) return project.path;
      const anchor = yield* projects.worktreeAnchor(project.id).pipe(Effect.orDie);
      return anchor ?? project.path;
    });

    const prune: WorktreesShape['prune'] = Effect.fn('Worktrees.prune')(function* (id) {
      const project = yield* projectFor(id);
      const folder = yield* discoveryFolder(project);
      const result = yield* run(() => pruneWorktrees(folder, GIT, pathEnv()));
      if (result._tag !== 'Pruned') {
        return yield* new WorktreesError({ reason: 'PruneFailed', detail: result.detail });
      }
    });

    const bindingMissing: WorktreesShape['bindingMissing'] = (id) =>
      folderOf(id).pipe(
        Effect.flatMap((folder) => Effect.promise(() => checkoutDirectoryMissing(folder))),
      );

    const projectWorktrees = Effect.fnUntraced(function* (id: ProjectId) {
      const project = yield* projectFor(id);
      const folder = yield* discoveryFolder(project);
      return yield* run(() => listWorktrees(folder, GIT, pathEnv()));
    });

    type Refusal = Extract<WorktreeRemovalReview, { _tag: 'Refused' }>;
    const refuse = (
      reason: Refusal['reason'],
      detail: string,
      sessions: Refusal['sessions'] = [],
    ): Refusal => ({ _tag: 'Refused', reason, detail, sessions });
    const removalError = (error: unknown) =>
      new WorktreesError({
        reason: 'RemovalFailed',
        detail: error instanceof Error ? error.message : String(error),
      });

    const linkedSessions = Effect.fnUntraced(function* (folder: string) {
      const key = yield* Effect.promise(() => checkoutKey(folder));
      const linked: WorktreeSession[] = [];
      const contains = (cwd: string) =>
        Effect.promise(async () => containsCheckoutFolder(key, await checkoutKey(cwd)));
      for (const { cwd, ...session } of yield* sessions.checkoutBindings(undefined, contains)) {
        if (yield* contains(cwd)) linked.push(session);
      }
      return linked;
    });

    const removalReview = Effect.fnUntraced(function* (id: ProjectId, folder: string) {
      const project = yield* projectFor(id);
      const listed = yield* projectWorktrees(id);
      if (listed._tag !== 'Available') return refuse('Unavailable', listed.detail);
      const primary = listed.entries[0];
      const key = folderKey(folder, process.platform);
      const entry = listed.entries.find(
        (candidate) => folderKey(candidate.path, process.platform) === key,
      );
      if (entry === undefined || primary === undefined || entry.missing) {
        return refuse('Missing', 'The requested Worktree is no longer available in this Project.');
      }
      if (entry.isPrimary) return refuse('Primary', 'The primary checkout cannot be removed.');
      if (entry.locked) return refuse('Locked', 'Git has locked this Worktree.');
      const entryKey = yield* Effect.promise(() => checkoutKey(entry.path));
      for (const other of listed.entries) {
        if (other === entry) continue;
        const otherKey = yield* Effect.promise(() => checkoutKey(other.path));
        if (containsCheckoutFolder(entryKey, otherKey)) {
          return refuse('Unavailable', 'This folder contains another registered Worktree.');
        }
      }
      const linked = yield* linkedSessions(entry.path);
      const active = linked.filter((session) => session.running);
      if (active.length > 0) {
        return refuse('Active', 'A linked Session is working or waiting for input.', active);
      }
      const snapshot = yield* reviewCheckout(
        entry,
        primary,
        pathEnv(),
        project.settings.targetRemote,
      );
      const latest = yield* linkedSessions(entry.path);
      const working = latest.filter((session) => session.running);
      if (working.length > 0) {
        return refuse('Active', 'A linked Session is working or waiting for input.', working);
      }
      const review = {
        ...snapshot,
        sessions: latest,
        revision: hashRemoval([snapshot.revision, latest.map((session) => session.id).sort()]),
      };
      return { review, entry, primary, project };
    });

    const reviewRemoval: WorktreesShape['reviewRemoval'] = (id, folder) =>
      removalReview(id, folder).pipe(
        Effect.map((result) => ('review' in result ? result.review : result)),
      );

    const remove: WorktreesShape['remove'] = Effect.fn('Worktrees.remove')(function* (
      id,
      folder,
      revision,
      deleteBranch,
    ) {
      // Validate the caller's path before reserving the registered folder.
      const checkout = yield* resolveCheckoutFolder(id, folder).pipe(Effect.option);
      if (Option.isNone(checkout))
        return refuse('Missing', 'The requested Worktree is unavailable.');
      const release = reserveRemoval(checkout.value);
      if (release === undefined) {
        const active = (yield* linkedSessions(checkout.value)).filter((session) => session.running);
        return refuse('Active', 'Worktree preparation or removal is already running.', active);
      }
      return yield* Effect.gen(function* () {
        const current = yield* removalReview(id, checkout.value);
        if (!('review' in current)) return current;
        const { review, entry, primary, project } = current;
        if (review.revision !== revision || (deleteBranch && review.deleteInto === null)) {
          return refuse(
            'Stale',
            'The Worktree changed. Review its current state before removing it.',
          );
        }

        const projectKey = yield* Effect.promise(() => checkoutKey(project.path));
        const entryKey = yield* Effect.promise(() => checkoutKey(entry.path));
        if (projects !== undefined && containsCheckoutFolder(entryKey, projectKey)) {
          yield* projects
            .rememberWorktreeAnchor(id, primary.path)
            .pipe(Effect.mapError(removalError));
        }
        return yield* removeCheckout(
          review,
          entry,
          primary,
          deleteBranch,
          pathEnv(),
          project.settings.targetRemote,
        );
      }).pipe(Effect.ensuring(Effect.sync(release)));
    }, Effect.uninterruptible);

    const resolveCheckoutFolder: WorktreesShape['resolveCheckoutFolder'] = Effect.fnUntraced(
      function* (id, folder) {
        const result = yield* projectWorktrees(id);
        if (result._tag !== 'Available') {
          return yield* new WorktreesError({
            reason: 'CheckoutUnavailable',
            detail: result.detail,
          });
        }
        const key = folderKey(folder, process.platform);
        const entry = result.entries.find(
          (candidate) => folderKey(candidate.path, process.platform) === key,
        );
        if (
          entry === undefined ||
          entry.missing ||
          (entry.branch === null && !entry.detached) ||
          !(yield* run(() => isDirectory(entry.path)))
        ) {
          return yield* new WorktreesError({
            reason: 'CheckoutUnavailable',
            detail: 'The Worktree folder is no longer available in this Project.',
          });
        }
        return entry.path;
      },
    );

    const listProject: WorktreesShape['listProject'] = Effect.fn('Worktrees.listProject')(
      function* (id) {
        const result = yield* projectWorktrees(id);
        if (result._tag !== 'Available') return unavailable(result);
        const checkoutPaths = yield* Effect.promise(() =>
          Promise.all(
            result.entries.map(async ({ path: folder }) => ({
              folder,
              key: await checkoutKey(folder),
            })),
          ),
        );
        // A Project can be registered from a subfolder, or a checkout can sit inside another.
        const bySpecificity = checkoutPaths.sort((a, b) => b.key.length - a.key.length);
        const linked = new Map<string, WorktreeSession[]>();
        for (const { cwd, ...session } of yield* sessions.checkoutBindings(id)) {
          const key = yield* Effect.promise(() => checkoutKey(cwd));
          const checkout = bySpecificity.find((candidate) =>
            containsCheckoutFolder(candidate.key, key),
          );
          if (checkout === undefined) continue;
          const bindings = linked.get(checkout.folder) ?? [];
          bindings.push(session);
          linked.set(checkout.folder, bindings);
        }
        const entries = yield* Effect.forEach(
          result.entries,
          Effect.fnUntraced(function* ({ isCurrent: _isCurrent, head: _head, ...entry }) {
            const createdFromBranch =
              branchOrigins === undefined || entry.branch === null
                ? null
                : yield* branchOrigins.get({ worktreePath: entry.path, branch: entry.branch });
            const status =
              entry.missing || (entry.branch === null && !entry.detached)
                ? null
                : yield* run(() => readWorktreeStatus(entry.path, GIT, pathEnv()));
            return { ...entry, status, createdFromBranch, sessions: linked.get(entry.path) ?? [] };
          }),
          { concurrency: 4 },
        );
        return { _tag: 'Available', entries };
      },
    );

    const prepareDraft: WorktreesShape['prepareDraft'] = Effect.fn('Worktrees.prepareDraft')(
      function* (id, branch, base, prRef) {
        if (!(yield* sessions.isDraft(id).pipe(Effect.mapError(() => notFound(id))))) {
          return {
            _tag: 'Rejected',
            reason: 'Busy',
            detail: 'This Session already has messages, so it stays in its worktree.',
          };
        }
        const folder = yield* folderOf(id);
        const busy: PrepareDraftResult = {
          _tag: 'Rejected',
          reason: 'Busy',
          detail: 'This Worktree is being removed.',
        };
        const releaseSource = reservePreparation(folder);
        if (releaseSource === undefined) return busy;
        return yield* Effect.gen(function* () {
          const created = yield* run(() =>
            prRef === undefined
              ? createWorktree(folder, branch, GIT, pathEnv(), base)
              : createWorktreeFromPullRequest(
                  folder,
                  branch,
                  prRef.remoteName,
                  prRef.number,
                  GIT,
                  pathEnv(),
                ),
          );
          if (created._tag === 'Rejected') return created;
          if (created._tag !== 'Created') return unavailable(created);
          const { head: _head, ...entry } = created.entry;
          const releaseCheckout = reservePreparation(entry.path);
          if (releaseCheckout === undefined) return busy;
          return yield* Effect.gen(function* () {
            if (
              branchOrigins !== undefined &&
              created.createdFromBranch !== null &&
              entry.branch !== null
            ) {
              yield* branchOrigins.record({
                worktreePath: entry.path,
                branch: entry.branch,
                createdFromBranch: created.createdFromBranch,
              });
            }
            return yield* sessions.setDraftFolder(id, entry.path).pipe(
              Effect.as<PrepareDraftResult>({ _tag: 'Prepared', entry }),
              Effect.catchTag('SessionError', (error) =>
                Effect.succeed<PrepareDraftResult>({
                  _tag: 'Rejected',
                  reason: 'StartFailed',
                  detail: error.detail,
                }),
              ),
            );
          }).pipe(Effect.ensuring(Effect.sync(releaseCheckout)));
        }).pipe(Effect.ensuring(Effect.sync(releaseSource)), Effect.uninterruptible);
      },
    );

    const unfinished = new Map<
      SessionId,
      {
        readonly entry: WorktreeEntry;
        readonly primaryPath: string;
        readonly command: string | null;
        readonly setupFailure: string | null;
        readonly copyPending: boolean;
      }
    >();
    const preparing = new Set<SessionId>();

    const prepareDraftStream: WorktreesShape['prepareDraftStream'] = (
      id,
      branch,
      base,
      setupCommandOverride,
      prRef,
      options,
    ) =>
      Stream.callback<WorktreePrepEvent, WorktreesError>(
        Effect.fnUntraced(function* (queue) {
          const controller = new AbortController();
          const emit = (event: WorktreePrepEvent) => Queue.offer(queue, event);
          const emitStep = (step: WorktreePrepStep) => emit({ _tag: 'Step', step });
          const finish = (result: WorktreePrepResult) =>
            emit({ _tag: 'Done', result }).pipe(Effect.andThen(Queue.end(queue)));

          if (preparing.has(id)) {
            yield* finish({
              _tag: 'Rejected',
              reason: 'Busy',
              detail: 'Worktree preparation is already running.',
            });
            return;
          }
          preparing.add(id);
          let releaseCheckout: (() => void) | undefined;
          let releaseSource: (() => void) | undefined;
          yield* Effect.gen(function* () {
            const draft = yield* sessions.isDraft(id).pipe(
              Effect.tapError(() =>
                Effect.sync(() => {
                  unfinished.delete(id);
                }),
              ),
              Effect.mapError(() => notFound(id)),
            );
            if (!draft) {
              unfinished.delete(id);
              yield* finish({
                _tag: 'Rejected',
                reason: 'Busy',
                detail: 'This Session already has messages, so it stays in its worktree.',
              });
              return;
            }

            const folder = yield* folderOf(id);
            releaseSource = reservePreparation(folder);
            if (releaseSource === undefined) {
              yield* finish({
                _tag: 'Rejected',
                reason: 'Busy',
                detail: 'This Worktree is being removed.',
              });
              return;
            }
            const recovery = options?.recovery;
            const pending = unfinished.get(id);
            if (
              recovery !== undefined &&
              (pending === undefined || pending.setupFailure === null)
            ) {
              yield* finish({
                _tag: 'Rejected',
                reason: 'StartFailed',
                detail: 'No failed setup to recover.',
              });
              return;
            }
            if (recovery === undefined && pending !== undefined && pending.setupFailure !== null) {
              yield* finish({ _tag: 'SetupFailed', detail: pending.setupFailure });
              return;
            }

            const create = Effect.gen(function* () {
              yield* emitStep({
                id: 'createWorktree',
                title: 'Create worktree',
                detail: branch,
                status: 'running',
              });

              // Git may finish after cancellation. Record ownership before honoring interruption.
              const created = yield* Effect.gen(function* () {
                const created = yield* run(() =>
                  prRef !== undefined
                    ? createWorktreeFromPullRequest(
                        folder,
                        branch,
                        prRef.remoteName,
                        prRef.number,
                        GIT,
                        pathEnv(),
                      )
                    : createWorktree(folder, branch, GIT, pathEnv(), base),
                );
                if (created._tag !== 'Created') return created;
                const { head: _head, ...entry } = created.entry;
                if (
                  branchOrigins !== undefined &&
                  created.createdFromBranch !== null &&
                  entry.branch !== null
                ) {
                  yield* branchOrigins.record({
                    worktreePath: entry.path,
                    branch: entry.branch,
                    createdFromBranch: created.createdFromBranch,
                  });
                }
                const command =
                  setupCommandOverride === null
                    ? null
                    : setupCommandOverride !== undefined
                      ? setupCommandOverride.trim() || null
                      : ((yield* configuredProject(folder, created.primaryPath))?.settings
                          .worktreeSetupCommand ??
                        (yield* Effect.promise(() => detectProjectSetupCommand(entry.path))));

                const staged = {
                  entry,
                  primaryPath: created.primaryPath,
                  command,
                  setupFailure: null,
                  copyPending: options?.copyProjectFiles !== false,
                };
                unfinished.set(id, staged);
                return { ...created, staged };
              }).pipe(Effect.uninterruptible);
              if (created._tag === 'Rejected') {
                yield* emitStep({
                  id: 'createWorktree',
                  title: 'Create worktree',
                  detail: branch,
                  status: 'failed',
                  output: created.detail,
                });
                yield* finish(created);
                return undefined;
              }
              if (created._tag !== 'Created') {
                const result = unavailable(created);
                yield* emitStep({
                  id: 'createWorktree',
                  title: 'Create worktree',
                  detail: branch,
                  status: 'failed',
                  output: result.detail,
                });
                yield* finish(result);
                return undefined;
              }

              yield* emitStep({
                id: 'createWorktree',
                title: 'Create worktree',
                detail: created.staged.entry.folderName,
                status: 'done',
              });

              return created.staged;
            });

            const worktree = pending ?? (yield* create);
            if (worktree === undefined) return;
            const { entry, command } = worktree;
            releaseCheckout = reservePreparation(entry.path);
            if (releaseCheckout === undefined) {
              yield* finish({
                _tag: 'Rejected',
                reason: 'Busy',
                detail: 'This Worktree is being removed.',
              });
              return;
            }
            if (pending !== undefined) {
              const listed = yield* run(() => listWorktrees(folder, GIT, pathEnv()));
              if (
                listed._tag !== 'Available' ||
                !listed.entries.some(
                  (candidate) => candidate.path === entry.path && !candidate.missing,
                )
              ) {
                unfinished.delete(id);
                const detail = 'The prepared Worktree is no longer available.';
                yield* emitStep({
                  id: 'createWorktree',
                  title: 'Create worktree',
                  status: 'failed',
                  output: detail,
                });
                yield* finish({ _tag: 'Rejected', reason: 'StartFailed', detail });
                return;
              }
              yield* emitStep({
                id: 'createWorktree',
                title: 'Create worktree',
                detail: entry.folderName,
                status: 'done',
              });
            }

            if (worktree.copyPending) {
              const project = yield* configuredProject(folder, worktree.primaryPath);
              const files = project?.settings.worktreeFiles ?? [];
              if (project !== undefined && files.length > 0) {
                const step = { id: 'copyProjectFiles', title: 'Copy Project files' } as const;
                yield* emitStep({ ...step, status: 'running' });
                const copied = yield* copyProjectFiles(project.path, entry.path, files).pipe(
                  Effect.uninterruptible,
                  Effect.result,
                );
                if (copied._tag === 'Failure') {
                  yield* emitStep({ ...step, status: 'failed', output: copied.failure.detail });
                  yield* finish({ _tag: 'CopyFailed', detail: copied.failure.detail });
                  return;
                }
                yield* emitStep({ ...step, status: 'done' });
              }
              unfinished.set(id, { ...worktree, copyPending: false });
            }

            if (command === null || recovery === 'skipSetup') {
              yield* emitStep({
                id: 'setupProject',
                title: 'Prepare project',
                status: 'skipped',
                ...(worktree.setupFailure === null ? {} : { output: worktree.setupFailure }),
              });
            } else {
              yield* emitStep({
                id: 'setupProject',
                title: 'Prepare project',
                detail: command,
                status: 'running',
              });
              const setupRun = runWorktreeSetupCommand(
                entry.path,
                command,
                (tail) => {
                  Queue.offerUnsafe(queue, {
                    _tag: 'Step',
                    step: {
                      id: 'setupProject',
                      title: 'Prepare project',
                      detail: command,
                      status: 'running',
                      output: tail,
                    },
                  });
                },
                controller.signal,
              );
              const setupResult = yield* Effect.promise(() => setupRun).pipe(
                Effect.onInterrupt(() =>
                  Effect.sync(() => controller.abort()).pipe(
                    Effect.andThen(Effect.promise(() => setupRun)),
                  ),
                ),
              );
              const output = setupResult.output.trim()
                ? setupResult.output
                : setupResult.ok
                  ? undefined
                  : setupResult.exitCode === null
                    ? 'The setup process did not complete.'
                    : 'Setup exited with code ' + setupResult.exitCode + '.';
              yield* emitStep({
                id: 'setupProject',
                title: 'Prepare project',
                detail: command,
                status: setupResult.ok ? 'done' : 'failed',
                ...(output === undefined ? {} : { output }),
              });
              if (!setupResult.ok) {
                const detail = output ?? 'Worktree setup command failed.';
                unfinished.set(id, { ...worktree, copyPending: false, setupFailure: detail });
                yield* finish({ _tag: 'SetupFailed', detail });
                return;
              }
            }

            unfinished.set(id, {
              ...worktree,
              command: null,
              setupFailure: null,
              copyPending: false,
            });
            yield* emitStep({
              id: 'startSession',
              title: 'Start session in worktree',
              status: 'running',
            });

            const started = yield* sessions.setDraftFolder(id, entry.path).pipe(
              Effect.uninterruptible,
              Effect.as<PrepareDraftResult>({ _tag: 'Prepared', entry }),
              Effect.catchTag('SessionError', (error) =>
                Effect.succeed<PrepareDraftResult>({
                  _tag: 'Rejected',
                  reason: 'StartFailed',
                  detail: error.detail,
                }),
              ),
            );

            if (started._tag === 'Prepared') {
              // Keep the completed checkout until the draft advances. A disconnected
              // caller may need confirmation again before sending its pending Message.
              yield* emitStep({
                id: 'startSession',
                title: 'Start session in worktree',
                status: 'done',
              });
            } else {
              yield* emitStep({
                id: 'startSession',
                title: 'Start session in worktree',
                status: 'failed',
                output: started.detail,
              });
            }
            yield* finish(started);
          }).pipe(
            Effect.catchCause((cause) => Queue.failCause(queue, cause)),
            Effect.onInterrupt(() => Effect.sync(() => controller.abort())),
            Effect.ensuring(
              Effect.sync(() => {
                releaseCheckout?.();
                releaseSource?.();
                preparing.delete(id);
              }),
            ),
            Effect.forkScoped,
          );
        }),
      );

    return {
      listProject,
      reviewRemoval,
      remove,
      prune,
      bindingMissing,
      resolveCheckoutFolder,
      list,
      prepareDraft,
      prepareDraftStream,
    };
  }),
);
