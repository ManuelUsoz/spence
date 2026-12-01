/**
 * Worktrees and Files RPCs over the real MessagePort transport with the production serialization, served from
 * real disposable Git repositories. The Session lookup maps a Session id to a folder and
 * records which folder a draft was moved to.
 */
import { execFile as execFileCb } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { promisify } from 'node:util';
import { describe, expect, it } from '@effect/vitest';
import { vi } from 'vitest';
import { Context, Deferred, Effect, Fiber, Layer, Option, Schedule, Stream } from 'effect';
import { RpcClient, RpcServer } from 'effect/rpc';
import { FilesRpcs } from '../../src/shared/files/files.rpc';
import { layerClientProtocol } from '../../src/shared/rpc/message-port-protocol';
import { SessionError, SessionId } from '../../src/shared/sessions/sessions.rpc';
import { WorktreesRpcs } from '../../src/shared/worktrees/worktrees.rpc';
import { Files, layerFiles } from '../files/files';
import { FolderPicker, layerFolders } from '../projects/folders';
import { layerProjects, Projects } from '../projects/projects';
import { layerSessionStore } from '../sessions/session-store';
import { Sessions, type SessionsShape } from '../sessions/sessions';
import { layerStore } from '../store/store';
import { BranchOrigins, type BranchOriginsShape } from '../worktrees/branch-origins';
import { layerWorktrees } from '../worktrees/worktrees';
import { clientPort, serverPort } from './ipc-fakes';
import { CheckoutFolderOpener, layerWorktreesHandlersWith } from './worktrees';
import { layerIpcServer, RpcPortHandoff } from './ipc-server';

// Each test runs real git commands; the 5 s default is too tight while the whole suite runs.
vi.setConfig({ testTimeout: 60_000 });

const execFile = promisify(execFileCb);
/** Tests that run many real git commands: the 5 s default is too tight while the whole suite runs. */
const LONG_TEST = 30_000;
const sessionId = SessionId.make('session-1');
const unknownSessionId = SessionId.make('session-unknown');

const git = async (cwd: string, ...args: string[]): Promise<void> => {
  await execFile('git', args, { cwd });
};

const makeRepo = Effect.acquireRelease(
  Effect.promise(async () => {
    const parent = await realpath(await mkdtemp(path.join(tmpdir(), 'spence-wt-transport-')));
    const dir = path.join(parent, 'app');
    await mkdir(dir);
    await git(dir, 'init', '-b', 'main');
    await git(dir, 'config', 'user.email', 'test@spence.local');
    await git(dir, 'config', 'user.name', 'Spence Test');
    await mkdir(path.join(dir, 'src'));
    await writeFile(path.join(dir, 'src', 'main.ts'), 'export const a = 1;\n');
    await writeFile(path.join(dir, '.gitignore'), 'dist/\n');
    await git(dir, 'add', '.');
    await git(dir, 'commit', '-m', 'initial commit');
    return parent;
  }),
  (parent) =>
    Effect.promise(() =>
      rm(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
    ),
);

interface Served {
  folder: string;
  /** True once the draft already ran a Turn: moving it is refused. */
  prompted: boolean;
  linkedFolder?: string;
  linkedRunning?: boolean;
  openFolder?: (folder: string) => Promise<string>;
  recordBranchOrigin?: BranchOriginsShape['record'];
}

const startServer = Effect.fnUntraced(function* (
  served: Served,
  worktreeFiles?: ReadonlyArray<string>,
) {
  const stub: Pick<SessionsShape, 'folderOf' | 'isDraft' | 'setDraftFolder' | 'checkoutBindings'> =
    {
      checkoutBindings: () =>
        Effect.succeed(
          served.linkedFolder === undefined
            ? []
            : [
                {
                  id: sessionId,
                  title: { autoIsPlaceholder: true },
                  status: served.linkedRunning === true ? 'blocked' : 'idle',
                  running: served.linkedRunning ?? false,
                  cwd: served.linkedFolder,
                },
              ],
        ),
      isDraft: () => Effect.succeed(!served.prompted),
      folderOf: (id) =>
        id === sessionId
          ? Effect.succeed(served.folder)
          : Effect.fail(new SessionError({ reason: 'NotFound', detail: 'No Session.' })),
      setDraftFolder: (id, folder) =>
        id !== sessionId
          ? Effect.fail(new SessionError({ reason: 'NotFound', detail: 'No Session.' }))
          : Effect.sync(() => {
              served.folder = folder;
            }),
    };
  const layerSessions = Layer.succeed(Sessions, stub as SessionsShape);
  const store = layerStore(path.join(path.dirname(served.folder), 'spence'));
  const projects = yield* Layer.build(
    layerProjects.pipe(
      Layer.provide(
        Layer.mergeAll(
          layerSessionStore.pipe(Layer.provide(store)),
          store,
          layerFolders,
          Layer.succeed(FolderPicker, { pick: Effect.succeed(Option.none()) }),
        ),
      ),
    ),
  );
  const project = yield* Projects.use((projects) => projects.addFolder(served.folder)).pipe(
    Effect.provideContext(projects),
  );
  const setWorktreeFiles = (files: ReadonlyArray<string>) =>
    Projects.use((projects) => projects.setSettings(project.id, { worktreeFiles: files })).pipe(
      Effect.provideContext(projects),
    );
  if (worktreeFiles !== undefined) yield* setWorktreeFiles(worktreeFiles);
  const layerHandlers = Layer.mergeAll(
    layerWorktreesHandlersWith.pipe(
      Layer.provide(
        served.recordBranchOrigin === undefined
          ? layerWorktrees
          : layerWorktrees.pipe(
              Layer.provide(
                Layer.succeed(BranchOrigins, {
                  record: served.recordBranchOrigin,
                  get: () => Effect.succeed(null),
                }),
              ),
            ),
      ),
      Layer.provide(
        Layer.succeed(CheckoutFolderOpener, served.openFolder ?? (() => Promise.resolve(''))),
      ),
      Layer.provide(layerSessions),
      Layer.provide(Layer.succeedContext(projects)),
    ),
    FilesRpcs.toLayer({
      'Files.list': ({ sessionId, path }) => Files.use((f) => f.list(sessionId, path)),
      'Files.read': ({ sessionId, path }) => Files.use((f) => f.read(sessionId, path)),
      'Files.search': ({ sessionId, query, limit }) =>
        Files.use((f) => f.search(sessionId, query, limit)),
    }).pipe(Layer.provide(layerFiles.pipe(Layer.provide(layerSessions)))),
  );
  const group = WorktreesRpcs.merge(FilesRpcs);
  const context = yield* Layer.build(
    RpcServer.layer(group).pipe(Layer.provideMerge(layerIpcServer), Layer.provide(layerHandlers)),
  );
  const handoff = Context.get(context, RpcPortHandoff);
  const { port1, port2 } = new MessageChannel();
  handoff.bind(serverPort(port1));
  const protocol = yield* Layer.build(layerClientProtocol(clientPort(port2)));
  const client = yield* RpcClient.make(group).pipe(Effect.provideContext(protocol));
  return { client, projectId: project.id, setWorktreeFiles };
});

describe('Worktrees over the MessagePort transport', () => {
  it.live(
    'protects the primary, a Git lock, and a linked Session waiting for input',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const checkout = path.join(parent, 'linked');
        yield* Effect.promise(() => git(repo, 'worktree', 'add', '-b', 'linked', checkout));
        const served = {
          folder: repo,
          prompted: true,
          linkedFolder: path.join(checkout, 'src'),
          linkedRunning: false,
        };
        const { client, projectId } = yield* startServer(served);
        const payload = { projectId, path: checkout };
        expect(yield* client['Worktrees.reviewRemoval']({ projectId, path: repo })).toMatchObject({
          _tag: 'Refused',
          reason: 'Primary',
        });
        const review = yield* client['Worktrees.reviewRemoval'](payload);
        if (review._tag !== 'Review') throw new Error('Expected a removal review');
        expect(review.sessions).toMatchObject([{ id: sessionId }]);
        const removal = { ...payload, revision: review.revision, deleteBranch: true };
        yield* Effect.promise(() => git(repo, 'worktree', 'lock', checkout));
        expect(yield* client['Worktrees.remove'](removal)).toMatchObject({
          _tag: 'Refused',
          reason: 'Locked',
        });
        yield* Effect.promise(() => git(repo, 'worktree', 'unlock', checkout));
        served.linkedRunning = true;
        expect(yield* client['Worktrees.remove'](removal)).toMatchObject({
          _tag: 'Refused',
          reason: 'Active',
          sessions: [{ id: sessionId, status: 'blocked' }],
        });
        served.linkedRunning = false;
        expect(yield* client['Worktrees.remove'](removal)).toEqual({
          _tag: 'Removed',
          branch: 'deleted',
        });
        yield* Effect.promise(async () => {
          await expect(git(repo, 'show-ref', '--verify', 'refs/heads/linked')).rejects.toThrow();
        });
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live(
    'keeps branch deletion unavailable when only a non-target branch contains it',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const checkout = path.join(parent, 'linked');
        yield* Effect.promise(async () => {
          await git(repo, 'worktree', 'add', '-b', 'linked', checkout);
          await git(checkout, 'commit', '--allow-empty', '-m', 'Unmerged');
          await git(repo, 'branch', 'integration', 'linked');
          await git(repo, 'branch', '--set-upstream-to=integration', 'linked');
        });
        const { client, projectId } = yield* startServer({ folder: repo, prompted: false });
        const payload = { projectId, path: checkout };
        const review = yield* client['Worktrees.reviewRemoval'](payload);
        if (review._tag !== 'Review') throw new Error('Expected a removal review');
        expect(review.deleteInto).toBeNull();
        expect(
          yield* client['Worktrees.remove']({
            ...payload,
            revision: review.revision,
            deleteBranch: true,
          }),
        ).toMatchObject({ _tag: 'Refused', reason: 'Stale' });
        expect(
          yield* client['Worktrees.remove']({
            ...payload,
            revision: review.revision,
            deleteBranch: false,
          }),
        ).toEqual({ _tag: 'Removed', branch: 'kept' });
        yield* Effect.promise(() => git(repo, 'show-ref', '--verify', 'refs/heads/linked'));
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live(
    'keeps the inventory reachable when the Project was registered from the removed checkout',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const checkout = path.join(parent, 'linked');
        yield* Effect.promise(() => git(repo, 'worktree', 'add', '-b', 'linked', checkout));
        const { client, projectId } = yield* startServer({ folder: checkout, prompted: false });
        const payload = { projectId, path: checkout };
        const review = yield* client['Worktrees.reviewRemoval'](payload);
        if (review._tag !== 'Review') throw new Error('Expected a removal review');
        expect(
          yield* client['Worktrees.remove']({
            ...payload,
            revision: review.revision,
            deleteBranch: false,
          }),
        ).toEqual({ _tag: 'Removed', branch: 'kept' });
        expect(yield* client['Worktrees.listProject']({ projectId })).toMatchObject({
          _tag: 'Available',
          entries: [{ branch: 'main', isPrimary: true }],
        });
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live(
    'deletes a branch merged into the Project target even if its upstream lacks the commit',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const checkout = path.join(parent, 'linked');
        yield* Effect.promise(async () => {
          await git(repo, 'branch', 'other');
          await git(repo, 'worktree', 'add', '-b', 'linked', checkout);
          await git(repo, 'branch', '--set-upstream-to=other', 'linked');
          await git(checkout, 'commit', '--allow-empty', '-m', 'Integrated into main only');
          await git(repo, 'merge', '--ff-only', 'linked');
        });
        const { client, projectId } = yield* startServer({ folder: repo, prompted: false });
        const payload = { projectId, path: checkout };
        const review = yield* client['Worktrees.reviewRemoval'](payload);
        if (review._tag !== 'Review') throw new Error('Expected a removal review');
        expect(review.deleteInto).toBe('main');
        expect(
          yield* client['Worktrees.remove']({
            ...payload,
            revision: review.revision,
            deleteBranch: true,
          }),
        ).toEqual({ _tag: 'Removed', branch: 'deleted' });
        yield* Effect.promise(() =>
          expect(git(repo, 'rev-parse', '--verify', 'refs/heads/linked')).rejects.toThrow(),
        );
        expect(yield* client['Worktrees.listProject']({ projectId })).toMatchObject({
          _tag: 'Available',
          entries: [{ branch: 'main' }],
        });
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live(
    'rejects stale removal after a second edit to the same dirty file',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const checkout = path.join(parent, 'linked');
        yield* Effect.promise(() => git(repo, 'worktree', 'add', '-b', 'linked', checkout));
        const edited = path.join(checkout, 'src', 'main.ts');
        yield* Effect.promise(() => writeFile(edited, 'first'));
        const { client, projectId } = yield* startServer({ folder: repo, prompted: false });
        const payload = { projectId, path: checkout };
        const before = yield* client['Worktrees.reviewRemoval'](payload);
        expect(before).toMatchObject({
          _tag: 'Review',
          changes: [{ path: 'src/main.ts', kind: 'unstaged' }],
        });
        if (before._tag !== 'Review') throw new Error('Expected a removal review');
        yield* Effect.promise(() => writeFile(edited, 'other'));
        expect(
          yield* client['Worktrees.remove']({
            ...payload,
            revision: before.revision,
            deleteBranch: false,
          }),
        ).toMatchObject({ _tag: 'Refused', reason: 'Stale' });
        expect(yield* Effect.promise(() => readFile(edited, 'utf8'))).toBe('other');
        const after = yield* client['Worktrees.reviewRemoval'](payload);
        if (after._tag !== 'Review') throw new Error('Expected a fresh removal review');
        expect(
          yield* client['Worktrees.remove']({
            ...payload,
            revision: after.revision,
            deleteBranch: false,
          }),
        ).toEqual({ _tag: 'Removed', branch: 'kept' });
        yield* Effect.promise(() => git(repo, 'show-ref', '--verify', 'refs/heads/linked'));
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live('rejects directories and paths outside the Project in Worktree file settings', () =>
    Effect.gen(function* () {
      const parent = yield* makeRepo;
      const repo = path.join(parent, 'app');
      const outside = path.join(parent, 'outside.txt');
      yield* Effect.promise(() => writeFile(outside, 'outside the Project'));
      const { client, setWorktreeFiles } = yield* startServer({ folder: repo, prompted: false });
      for (const file of ['src', '../outside.txt', outside]) {
        const failure = yield* setWorktreeFiles([file]).pipe(Effect.flip);
        expect(failure).toMatchObject({ reason: 'InvalidWorktreeFile' });
      }
      expect(yield* client['Worktrees.list']({ sessionId })).toMatchObject({
        _tag: 'Available',
        hasProjectFiles: false,
      });
    }).pipe(Effect.scoped),
  );
  it.live.each([true, false])(
    'applies the per-Worktree file copy choice (%s) before setup',
    (copy) =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        yield* Effect.promise(async () => {
          await writeFile(path.join(repo, '.git', 'info', 'exclude'), '.env.local\n');
          await writeFile(path.join(repo, '.env.local'), 'local settings');
          await writeFile(path.join(repo, 'other.txt'), 'leave here');
        });
        const { client } = yield* startServer({ folder: repo, prompted: false }, ['.env.local']);
        const events = yield* client['Worktrees.prepareDraftStream']({
          sessionId,
          branch: 'wt/copy',
          setupCommand: `node -e "const fs = require('node:fs'); if (fs.existsSync('.env.local') !== ${copy} || fs.existsSync('other.txt')) process.exit(1)"`,
          ...(copy ? {} : { copyProjectFiles: false }),
        }).pipe(Stream.runCollect);
        expect([...events].at(-1)).toMatchObject({ _tag: 'Done', result: { _tag: 'Prepared' } });
      }).pipe(Effect.scoped),
  );

  it.live('resumes a checkout after the preparation stream is interrupted during creation', () =>
    Effect.gen(function* () {
      const parent = yield* makeRepo;
      const repo = path.join(parent, 'app');
      const recording = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const served: Served = {
        folder: repo,
        prompted: false,
        recordBranchOrigin: () =>
          Deferred.succeed(recording, undefined).pipe(Effect.andThen(Deferred.await(release))),
      };
      const { client } = yield* startServer(served);
      yield* Effect.addFinalizer(() => Deferred.succeed(release, undefined));
      const prepare = () =>
        client['Worktrees.prepareDraftStream']({
          sessionId,
          branch: 'resumable',
          setupCommand: null,
        }).pipe(Stream.runCollect);
      const fiber = yield* prepare().pipe(Effect.forkChild);
      yield* Deferred.await(recording);
      yield* Fiber.interrupt(fiber);
      // The next RPC uses the same port after cancellation while the checkout exists.
      yield* client['Worktrees.list']({ sessionId });
      yield* Deferred.succeed(release, undefined);
      const result = yield* Effect.gen(function* () {
        const event = [...(yield* prepare())].at(-1);
        if (
          event?._tag === 'Done' &&
          event.result._tag === 'Rejected' &&
          event.result.reason === 'Busy'
        ) {
          return yield* Effect.fail('Preparation is still finishing');
        }
        return event;
      }).pipe(Effect.retry({ schedule: Schedule.spaced('50 millis'), times: 40 }));
      expect(result).toMatchObject({ _tag: 'Done', result: { _tag: 'Prepared' } });
      expect(served.folder).toBe(path.join(parent, 'app.worktrees', 'resumable'));
    }).pipe(Effect.scoped),
  );

  it.live('returns the prepared checkout again when the draft missed the final result', () =>
    Effect.gen(function* () {
      const parent = yield* makeRepo;
      const served: Served = { folder: path.join(parent, 'app'), prompted: false };
      const { client } = yield* startServer(served);
      const prepare = () =>
        client['Worktrees.prepareDraftStream']({
          sessionId,
          branch: 'prepared',
          setupCommand: null,
        });
      const steps = [
        ...(yield* prepare().pipe(
          Stream.takeUntil(
            (event) =>
              event._tag === 'Step' &&
              event.step.id === 'startSession' &&
              event.step.status === 'done',
          ),
          Stream.runCollect,
        )),
      ];
      expect(steps.at(-1)).toMatchObject({
        _tag: 'Step',
        step: { id: 'startSession', status: 'done' },
      });
      expect(served.folder).toBe(path.join(parent, 'app.worktrees', 'prepared'));
      const replay = [...(yield* prepare().pipe(Stream.runCollect))];
      expect(replay.at(-1)).toMatchObject({ _tag: 'Done', result: { _tag: 'Prepared' } });
    }).pipe(Effect.scoped),
  );

  it.live('pauses on a directory conflict and retries the copy in the same checkout', () =>
    Effect.gen(function* () {
      const parent = yield* makeRepo;
      const repo = path.join(parent, 'app');
      const source = path.join(repo, '.env.local');
      yield* Effect.promise(() => writeFile(source, 'local settings'));
      const served: Served = { folder: repo, prompted: false };
      const { client } = yield* startServer(served, ['.env.local']);
      const prepare = () =>
        client['Worktrees.prepareDraftStream']({
          sessionId,
          branch: 'wt/recover-copy',
          setupCommand: "node -e \"require('node:fs').readFileSync('.env.local')\"",
        }).pipe(Stream.runCollect);
      yield* Effect.promise(async () => {
        await rm(source);
        await mkdir(source);
      });

      const failed = [...(yield* prepare())];
      expect(failed).toContainEqual(
        expect.objectContaining({
          _tag: 'Step',
          step: expect.objectContaining({ id: 'copyProjectFiles', status: 'failed' }),
        }),
      );
      expect(failed.at(-1)).toMatchObject({ _tag: 'Done', result: { _tag: 'CopyFailed' } });
      expect(
        failed.some((event) => event._tag === 'Step' && event.step.id === 'setupProject'),
      ).toBe(false);
      expect(served.folder).toBe(repo);

      yield* Effect.promise(async () => {
        await rm(source, { recursive: true });
        await writeFile(source, 'local settings');
      });
      const recovered = [...(yield* prepare())];
      expect(recovered.at(-1)).toMatchObject({ _tag: 'Done', result: { _tag: 'Prepared' } });
      expect(
        yield* Effect.promise(() => readFile(path.join(served.folder, '.env.local'), 'utf8')),
      ).toBe('local settings');
    }).pipe(Effect.scoped),
  );

  it.live(
    'reports dirty state and upstream divergence for registered Project Worktrees',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const tracking = path.join(parent, 'tracking');
        const detached = path.join(parent, 'detached');
        const missing = path.join(parent, 'missing');
        yield* Effect.promise(async () => {
          await git(repo, 'worktree', 'add', '--track', '-b', 'tracking', tracking, 'main');
          await git(repo, 'worktree', 'add', '--detach', detached);
          await git(repo, 'commit', '--allow-empty', '-m', 'Advance upstream');
          await git(tracking, 'commit', '--allow-empty', '-m', 'First local commit');
          await git(tracking, 'commit', '--allow-empty', '-m', 'Second local commit');
          await writeFile(path.join(tracking, 'untracked.txt'), 'uncommitted');
          await writeFile(path.join(detached, 'src', 'main.ts'), 'modified');
          await git(repo, 'worktree', 'add', '-b', 'missing-checkout', missing);
          await rm(missing, { recursive: true });
        });
        const { client, projectId } = yield* startServer({ folder: repo, prompted: false });

        const result = yield* client['Worktrees.listProject']({ projectId });
        expect(result).toMatchObject({
          _tag: 'Available',
          entries: expect.arrayContaining([
            expect.objectContaining({
              path: repo,
              branch: 'main',
              isPrimary: true,
              status: { dirty: false, upstream: null },
            }),
            expect.objectContaining({
              path: tracking,
              branch: 'tracking',
              status: { dirty: true, upstream: { ahead: 2, behind: 1 } },
            }),
            expect.objectContaining({
              path: detached,
              branch: null,
              detached: true,
              status: { dirty: true, upstream: null },
            }),
            expect.objectContaining({
              path: missing,
              branch: 'missing-checkout',
              missing: true,
              status: null,
            }),
          ]),
        });
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live(
    'prunes missing Git registrations while preserving existing checkouts and Session bindings',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const present = path.join(parent, 'present');
        const missing = path.join(parent, 'missing');
        const locked = path.join(parent, 'locked');
        yield* Effect.promise(async () => {
          await git(repo, 'worktree', 'add', '--detach', present);
          await git(repo, 'worktree', 'add', '-b', 'missing-side', missing);
          await git(repo, 'worktree', 'add', '--lock', '-b', 'locked-side', locked);
          await rm(missing, { recursive: true });
          await rm(locked, { recursive: true });
        });
        const served = { folder: repo, prompted: true, linkedFolder: missing };
        const { client, projectId } = yield* startServer(served);
        served.folder = missing;
        expect(yield* client['Worktrees.bindingMissing']({ sessionId })).toBe(true);
        const before = yield* client['Worktrees.listProject']({ projectId });
        expect(
          before._tag === 'Available' && before.entries.find((entry) => entry.path === missing),
        ).toMatchObject({ missing: true, sessions: [{ id: sessionId }] });

        yield* client['Worktrees.prune']({ projectId });

        const after = yield* client['Worktrees.listProject']({ projectId });
        if (after._tag !== 'Available') throw new Error('expected Available');
        expect(after.entries.map((entry) => entry.path)).toEqual(
          expect.arrayContaining([repo, present, locked]),
        );
        expect(after.entries.some((entry) => entry.path === missing)).toBe(false);
        expect(yield* client['Worktrees.bindingMissing']({ sessionId })).toBe(true);
        expect(
          yield* Effect.promise(() => readFile(path.join(present, 'src', 'main.ts'), 'utf8')),
        ).toContain('export const a = 1;');
        yield* Effect.promise(() => git(repo, 'show-ref', '--verify', 'refs/heads/missing-side'));
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live(
    'opens only existing registered checkout folders through the owning Device',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const checkout = path.join(parent, 'checkout');
        const opened: string[] = [];
        yield* Effect.promise(() => git(repo, 'worktree', 'add', '--detach', checkout));
        const { client, projectId } = yield* startServer({
          folder: repo,
          prompted: false,
          openFolder: (folder) => {
            opened.push(folder);
            return Promise.resolve('');
          },
        });

        yield* client['Worktrees.openFolder']({ projectId, path: checkout });
        const outside = yield* client['Worktrees.openFolder']({ projectId, path: parent }).pipe(
          Effect.flip,
        );
        expect(outside).toMatchObject({ reason: 'CheckoutUnavailable' });

        yield* Effect.promise(() => rm(checkout, { recursive: true }));
        const stale = yield* client['Worktrees.openFolder']({ projectId, path: checkout }).pipe(
          Effect.flip,
        );
        expect(stale).toMatchObject({ reason: 'CheckoutUnavailable' });
        expect(opened).toEqual([checkout]);
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live(
    'lists the Worktrees, then prepares a draft Session in a new one started from the chosen base',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        yield* Effect.promise(async () => {
          await git(repo, 'checkout', '-b', 'develop');
          await writeFile(path.join(repo, 'dev.txt'), 'dev\n');
          await git(repo, 'add', '.');
          await git(repo, 'commit', '-m', 'develop work');
          await git(repo, 'checkout', 'main');
        });
        const served: Served = { folder: repo, prompted: false };
        const { client } = yield* startServer(served);

        const before = yield* client['Worktrees.list']({ sessionId });
        if (before._tag !== 'Available') throw new Error('expected Available');
        expect(before.canSelect).toBe(true);
        expect(before.entries.map((e) => e.branch)).toEqual(['main']);

        const prepared = yield* client['Worktrees.prepareDraft']({
          sessionId,
          branch: 'wt/side',
          base: 'develop',
        });

        expect(prepared._tag).toBe('Prepared');
        if (prepared._tag !== 'Prepared') return;
        expect(prepared.entry.branch).toBe('wt/side');
        expect(served.folder).toBe(prepared.entry.path);
        const started = yield* Effect.promise(() =>
          readFile(path.join(prepared.entry.path, 'dev.txt'), 'utf8'),
        );
        expect(started.replace(/\r\n/g, '\n')).toBe('dev\n');
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live(
    'refuses once the Session ran a Turn, and says why a worktree cannot be made, changing nothing',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const served: Served = { folder: repo, prompted: true };
        const { client } = yield* startServer(served);

        const busy = yield* client['Worktrees.prepareDraft']({ sessionId, branch: 'wt/late' });
        expect(busy).toMatchObject({ _tag: 'Rejected', reason: 'Busy' });

        served.prompted = false;
        const taken = yield* client['Worktrees.prepareDraft']({ sessionId, branch: 'main' });
        const unknownBase = yield* client['Worktrees.prepareDraft']({
          sessionId,
          branch: 'wt/x',
          base: 'nope',
        });
        const invalid = yield* client['Worktrees.prepareDraft']({ sessionId, branch: 'bad name' });

        expect(taken).toMatchObject({ _tag: 'Rejected', reason: 'BranchExists' });
        expect(unknownBase).toMatchObject({ _tag: 'Rejected', reason: 'UnknownBase' });
        expect(invalid).toMatchObject({ _tag: 'Rejected', reason: 'InvalidBranch' });
        expect(served.folder).toBe(repo);
      }).pipe(Effect.scoped),
    LONG_TEST,
  );

  it.live('reports an unknown Session as a typed WorktreesError', () =>
    Effect.gen(function* () {
      const parent = yield* makeRepo;
      const { client } = yield* startServer({ folder: path.join(parent, 'app'), prompted: false });

      const failed = yield* client['Worktrees.list']({ sessionId: unknownSessionId }).pipe(
        Effect.flip,
      );

      expect(failed).toMatchObject({ _tag: 'WorktreesError', reason: 'SessionNotFound' });
    }).pipe(Effect.scoped),
  );

  it.live(
    'streams worktree preparation steps including setup command execution over MessagePort',
    () =>
      Effect.gen(function* () {
        const parent = yield* makeRepo;
        const repo = path.join(parent, 'app');
        const served: Served = { folder: repo, prompted: false };
        const { client } = yield* startServer(served);

        const events = yield* client['Worktrees.prepareDraftStream']({
          sessionId,
          branch: 'wt/streamed',
          setupCommand: 'node -e "console.log(process.cwd())"',
        }).pipe(Stream.runCollect);

        const list = [...events];
        const done = list.find((event) => event._tag === 'Done');
        expect(done?._tag).toBe('Done');
        if (done?._tag === 'Done') {
          expect(done.result._tag).toBe('Prepared');
        }
        const setupDone = list.find(
          (event) =>
            event._tag === 'Step' &&
            event.step.id === 'setupProject' &&
            event.step.status === 'done',
        );
        expect(setupDone).toBeDefined();
      }).pipe(Effect.scoped),
    LONG_TEST,
  );
});

describe('Files over the MessagePort transport', () => {
  it.live('lists a folder, reads a file, and refuses a path outside the folder', () =>
    Effect.gen(function* () {
      const parent = yield* makeRepo;
      const { client } = yield* startServer({ folder: path.join(parent, 'app'), prompted: false });

      const root = yield* client['Files.list']({ sessionId, path: '' });
      if (root._tag !== 'Listing') throw new Error('expected Listing');
      expect(root.entries.map((e) => [e.name, e.kind])).toEqual([
        ['src', 'Dir'],
        ['.gitignore', 'File'],
      ]);

      const file = yield* client['Files.read']({ sessionId, path: 'src/main.ts' });
      expect(file).toEqual({ _tag: 'Text', content: 'export const a = 1;\n', size: 20 });

      const escaped = yield* client['Files.read']({ sessionId, path: '../outside' });
      expect(escaped._tag).toBe('Invalid');

      const searched = yield* client['Files.search']({ sessionId, query: 'main' });
      expect(searched).toEqual({
        _tag: 'Matches',
        paths: ['src/main.ts'],
        truncated: false,
      });
    }).pipe(Effect.scoped),
  );
});
