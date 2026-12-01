import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import { Effect } from 'effect';
import {
  WorktreesError,
  type WorktreeRemovalReview,
  type WorktreeRemovalResult,
} from '../../src/shared/worktrees/worktrees.rpc';
import { resolveProjectRemote } from '../git-hosts/git-host';
import { dirIdentityOrNull, resolveWorktreeContext, runGit } from '../source-control/git-exec';
import { listWorktrees, type WorktreeEntry } from './worktrees-core';

type Review = Extract<WorktreeRemovalReview, { _tag: 'Review' }>;
type Change = Review['changes'][number];

export const hashRemoval = (snapshot: unknown): string =>
  createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');

const removalFailed = (detail: string) => new WorktreesError({ reason: 'RemovalFailed', detail });

const fromFile = <A>(read: () => Promise<A>) =>
  Effect.tryPromise({
    try: read,
    catch: (error) => removalFailed(error instanceof Error ? error.message : String(error)),
  });

const fileIdentity = async (file: string) => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
};

const fingerprint = Effect.fnUntraced(function* (
  file: string,
): Effect.fn.Return<string, WorktreesError> {
  const info = yield* Effect.tryPromise({ try: () => lstat(file), catch: (error) => error }).pipe(
    Effect.catch((error) =>
      error instanceof Error && 'code' in error && error.code === 'ENOENT'
        ? Effect.succeed(null)
        : Effect.fail(removalFailed(error instanceof Error ? error.message : String(error))),
    ),
  );
  if (info === null) return 'missing';
  if (info.isSymbolicLink()) {
    return hashRemoval(['link', yield* fromFile(() => readlink(file))]);
  }
  if (info.isDirectory()) {
    const children = [];
    const names = yield* fromFile(() => readdir(file));
    for (const name of names.sort()) {
      children.push([name, yield* fingerprint(path.join(file, name))]);
    }
    return hashRemoval(['directory', children]);
  }
  if (!info.isFile())
    return yield* removalFailed('The Worktree contains a special file Git cannot review.');
  return hashRemoval(['file', info.mode, yield* fromFile(() => fileIdentity(file))]);
});

type Target = { readonly ref: string; readonly oid: string; readonly name: string };
type Git = (args: ReadonlyArray<string>, cwd?: string) => ReturnType<typeof runGit>;

const mergedTarget = Effect.fnUntraced(function* (
  git: Git,
  branch: string | null,
  head: string,
  primary: WorktreeEntry,
  override?: string,
): Effect.fn.Return<Target | null> {
  if (branch === null || !head) return null;
  const remotes = yield* Effect.promise(() => git(['remote', '-v']));
  if (!remotes.ok) return null;
  let ref: string;
  let name: string;
  if (remotes.stdout.trim() === '' && !override) {
    if (primary.branch === null || primary.branch === branch) return null;
    name = primary.branch;
    ref = 'refs/heads/' + name;
  } else {
    const remote = override || resolveProjectRemote(remotes.stdout)?.targetRemoteName;
    if (!remote) return null;
    const prefix = 'refs/remotes/' + remote + '/';
    const symbolic = yield* Effect.promise(() => git(['symbolic-ref', '--quiet', prefix + 'HEAD']));
    ref = symbolic.stdout.trim();
    if (!symbolic.ok || !ref.startsWith(prefix) || ref === prefix + branch) return null;
    name = remote + '/' + ref.slice(prefix.length);
  }
  const oid = yield* Effect.promise(() => git(['rev-parse', '--verify', ref + '^{commit}']));
  const tip = oid.stdout.trim();
  if (!oid.ok || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(tip)) return null;
  const merged = yield* Effect.promise(() => git(['merge-base', '--is-ancestor', head, tip]));
  return merged.ok ? { ref, oid: tip, name } : null;
});

export const reviewCheckout = Effect.fnUntraced(function* (
  entry: WorktreeEntry,
  primary: WorktreeEntry,
  pathEnv: string,
  remote?: string,
): Effect.fn.Return<Omit<Review, 'sessions'>, WorktreesError> {
  const [checkout, repository] = yield* Effect.promise(() =>
    Promise.all([
      resolveWorktreeContext(entry.path, 'git', pathEnv),
      resolveWorktreeContext(primary.path, 'git', pathEnv),
    ]),
  );
  if (
    checkout._tag !== 'Available' ||
    repository._tag !== 'Available' ||
    checkout.commonDirRealPath !== repository.commonDirRealPath ||
    checkout.gitDirRealPath === repository.gitDirRealPath
  ) {
    return yield* removalFailed(
      'The registered Worktree folder no longer matches this repository.',
    );
  }
  const git: Git = (args, cwd = primary.path) => runGit('git', args, cwd, pathEnv);
  const [status, target, identity, metadata] = yield* Effect.all(
    [
      Effect.promise(() =>
        git(
          [
            '--no-optional-locks',
            'status',
            '--porcelain=v2',
            '-z',
            '--no-renames',
            '-uall',
            '--ignored=matching',
            '--ignore-submodules=none',
          ],
          entry.path,
        ),
      ),
      mergedTarget(git, entry.branch, entry.head, primary, remote),
      Effect.promise(() => dirIdentityOrNull(entry.path)),
      Effect.promise(() => dirIdentityOrNull(checkout.gitDirRealPath)),
    ],
    { concurrency: 'unbounded' },
  );
  if (!status.ok)
    return yield* removalFailed(status.stderr.trim() || 'Git could not review the Worktree.');
  if (identity === null || metadata === null)
    return yield* removalFailed('The Worktree folder changed.');

  const changes: Change[] = [];
  const contents: Array<readonly [string, string]> = [];
  for (const record of status.stdout.split('\0')) {
    if (record === '') continue;
    const type = record[0];
    if (type !== '?' && type !== '!' && type !== '1' && type !== 'u') {
      return yield* removalFailed('Git returned an unrecognized Worktree status.');
    }
    const fields = type === '1' ? 8 : type === 'u' ? 10 : 1;
    let start = 0;
    for (let index = 0; index < fields; index++) start = record.indexOf(' ', start) + 1;
    const file = record.slice(start);
    const relative = path.relative(entry.path, path.join(entry.path, file));
    if (
      !file ||
      file.includes('\uFFFD') ||
      !relative ||
      relative === '..' ||
      relative.startsWith('..' + path.sep) ||
      path.isAbsolute(relative)
    ) {
      return yield* removalFailed('Git returned a file path that cannot be reviewed safely.');
    }
    if (type === '?' || type === '!') {
      changes.push({ path: file, kind: type === '?' ? 'untracked' : 'ignored' });
    } else {
      if (record[5] === 'S')
        return yield* removalFailed('Review and clean the modified submodule first.');
      if (record[2] !== '.') changes.push({ path: file, kind: 'staged' });
      if (record[3] !== '.') changes.push({ path: file, kind: 'unstaged' });
    }
    contents.push([file, yield* fingerprint(path.join(entry.path, file))]);
  }
  if (changes.length > 0) {
    const index = yield* Effect.promise(() => git(['ls-files', '--stage', '-z'], entry.path));
    if (!index.ok || index.stdout.split('\0').some((file) => file.startsWith('160000 '))) {
      return yield* removalFailed('Git cannot safely force-remove this Worktree with submodules.');
    }
  }
  return {
    _tag: 'Review',
    path: entry.path,
    branch: entry.branch,
    changes,
    deleteInto: target?.name ?? null,
    revision: hashRemoval({
      entry,
      identity,
      metadata,
      target,
      status: status.stdout,
      contents,
    }),
  };
});

export const removeCheckout = Effect.fnUntraced(function* (
  review: Review,
  entry: WorktreeEntry,
  primary: WorktreeEntry,
  deleteBranch: boolean,
  pathEnv: string,
  remote?: string,
): Effect.fn.Return<WorktreeRemovalResult, WorktreesError> {
  const git: Git = (args, cwd = primary.path) => runGit('git', args, cwd, pathEnv);
  const removed = yield* Effect.promise(() =>
    git([
      'worktree',
      'remove',
      ...(review.changes.length > 0 ? ['--force'] : []),
      '--',
      entry.path,
    ]),
  );
  if (!removed.ok)
    return yield* removalFailed(removed.stderr.trim() || 'Git could not remove the Worktree.');
  const branch = entry.branch;
  if (!deleteBranch || branch === null) return { _tag: 'Removed', branch: 'kept' } as const;

  const kept = (detail: string) =>
    ({
      _tag: 'Removed',
      branch: 'kept',
      branchWarning: detail,
    }) as const;
  const target = yield* mergedTarget(git, branch, entry.head, primary, remote);
  if (target === null || target.name !== review.deleteInto) {
    return kept('The merge target changed. The local branch was kept.');
  }

  const listed = yield* Effect.promise(() => listWorktrees(primary.path, 'git', pathEnv));
  if (
    listed._tag !== 'Available' ||
    listed.entries.some((checkout) => checkout.branch === branch)
  ) {
    return kept('Git could not confirm that the branch is unused. The local branch was kept.');
  }

  // Verify that both refs still point to the commits we checked when Git deletes the branch.
  const ref = 'refs/heads/' + branch;
  const transaction =
    'verify ' + target.ref + ' ' + target.oid + '\ndelete ' + ref + ' ' + entry.head + '\n';
  const deleted = yield* Effect.promise(() =>
    runGit('git', ['update-ref', '--no-deref', '--stdin'], primary.path, pathEnv, transaction),
  );
  return deleted.ok
    ? ({ _tag: 'Removed', branch: 'deleted' } as const)
    : kept(deleted.stderr.trim() || 'Git kept the local branch.');
});
