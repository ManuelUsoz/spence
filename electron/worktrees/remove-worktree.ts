import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import type {
  WorktreeRemovalReview,
  WorktreeSession,
} from '../../src/shared/worktrees/worktrees.rpc';
import { resolveProjectRemote } from '../git-hosts/git-host';
import { dirIdentityOrNull, resolveWorktreeContext, runGit } from '../source-control/git-exec';
import type { WorktreeEntry } from './worktrees-core';

type Review = Extract<WorktreeRemovalReview, { _tag: 'Review' }>;
type Change = Review['changes'][number];

export const hashRemoval = (snapshot: unknown): string =>
  createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');

const fingerprint = async (file: string): Promise<string> => {
  const info = await lstat(file).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  });
  if (info === null) return 'missing';
  if (info.isSymbolicLink()) return hashRemoval(['link', await readlink(file)]);
  if (info.isDirectory()) {
    const children = [];
    for (const name of (await readdir(file)).sort()) {
      children.push([name, await fingerprint(path.join(file, name))]);
    }
    return hashRemoval(['directory', children]);
  }
  if (!info.isFile()) throw new Error('The Worktree contains a special file Git cannot review.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hashRemoval(['file', info.mode, hash.digest('hex')]);
};

type Target = { readonly ref: string; readonly oid: string; readonly name: string };
type Git = (args: ReadonlyArray<string>, cwd?: string) => ReturnType<typeof runGit>;

const mergedTarget = async (
  git: Git,
  branch: string | null,
  head: string,
  primary: WorktreeEntry,
  override?: string,
): Promise<Target | null> => {
  if (branch === null || !head) return null;
  const remotes = await git(['remote', '-v']);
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
    const symbolic = await git(['symbolic-ref', '--quiet', prefix + 'HEAD']);
    ref = symbolic.stdout.trim();
    if (!symbolic.ok || !ref.startsWith(prefix) || ref === prefix + branch) return null;
    name = remote + '/' + ref.slice(prefix.length);
  }
  const oid = await git(['rev-parse', '--verify', ref + '^{commit}']);
  const tip = oid.stdout.trim();
  if (!oid.ok || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(tip)) return null;
  const merged = await git(['merge-base', '--is-ancestor', head, tip]);
  return merged.ok ? { ref, oid: tip, name } : null;
};

export const reviewCheckout = async (
  entry: WorktreeEntry,
  primary: WorktreeEntry,
  sessions: ReadonlyArray<WorktreeSession>,
  pathEnv: string,
  remote?: string,
): Promise<Review> => {
  const [checkout, repository] = await Promise.all([
    resolveWorktreeContext(entry.path, 'git', pathEnv),
    resolveWorktreeContext(primary.path, 'git', pathEnv),
  ]);
  if (
    checkout._tag !== 'Available' ||
    repository._tag !== 'Available' ||
    checkout.commonDirRealPath !== repository.commonDirRealPath ||
    checkout.gitDirRealPath === repository.gitDirRealPath
  ) {
    throw new Error('The registered Worktree folder no longer matches this repository.');
  }
  const git: Git = (args, cwd = primary.path) => runGit('git', args, cwd, pathEnv);
  const [status, target, identity, metadata] = await Promise.all([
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
    mergedTarget(git, entry.branch, entry.head, primary, remote),
    dirIdentityOrNull(entry.path),
    dirIdentityOrNull(checkout.gitDirRealPath),
  ]);
  if (!status.ok) throw new Error(status.stderr.trim() || 'Git could not review the Worktree.');
  if (identity === null || metadata === null) throw new Error('The Worktree folder changed.');

  const changes: Change[] = [];
  const contents: Array<readonly [string, string]> = [];
  for (const record of status.stdout.split('\0')) {
    if (record === '') continue;
    const type = record[0];
    if (type !== '?' && type !== '!' && type !== '1' && type !== 'u') {
      throw new Error('Git returned an unrecognized Worktree status.');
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
      throw new Error('Git returned a file path that cannot be reviewed safely.');
    }
    if (type === '?' || type === '!') {
      changes.push({ path: file, kind: type === '?' ? 'untracked' : 'ignored' });
    } else {
      if (record[5] === 'S') throw new Error('Review and clean the modified submodule first.');
      if (record[2] !== '.') changes.push({ path: file, kind: 'staged' });
      if (record[3] !== '.') changes.push({ path: file, kind: 'unstaged' });
    }
    contents.push([file, await fingerprint(path.join(entry.path, file))]);
  }
  if (changes.length > 0) {
    const index = await git(['ls-files', '--stage', '-z'], entry.path);
    if (!index.ok || index.stdout.split('\0').some((file) => file.startsWith('160000 '))) {
      throw new Error('Git cannot safely force-remove this Worktree with submodules.');
    }
  }
  return {
    _tag: 'Review',
    path: entry.path,
    branch: entry.branch,
    changes,
    sessions,
    deleteInto: target?.name ?? null,
    revision: hashRemoval({
      entry,
      identity,
      metadata,
      target,
      status: status.stdout,
      contents,
      sessions: sessions.map((session) => session.id).sort(),
    }),
  };
};

export const removeCheckout = async (
  review: Review,
  entry: WorktreeEntry,
  primary: WorktreeEntry,
  deleteBranch: boolean,
  pathEnv: string,
  remote?: string,
) => {
  const git: Git = (args, cwd = primary.path) => runGit('git', args, cwd, pathEnv);
  const removed = await git([
    'worktree',
    'remove',
    ...(review.changes.length > 0 ? ['--force'] : []),
    '--',
    entry.path,
  ]);
  if (!removed.ok) throw new Error(removed.stderr.trim() || 'Git could not remove the Worktree.');
  const branch = entry.branch;
  if (!deleteBranch || branch === null) return { _tag: 'Removed', branch: 'kept' } as const;

  const kept = (detail: string) =>
    ({
      _tag: 'Removed',
      branch: 'kept',
      branchWarning: detail,
    }) as const;
  const current = await git(['rev-parse', '--verify', 'refs/heads/' + branch]);
  const target = await mergedTarget(git, branch, entry.head, primary, remote);
  if (!current.ok || current.stdout.trim() !== entry.head || target?.name !== review.deleteInto) {
    return kept('The branch or its merge target changed. The local branch was kept.');
  }
  const deleted = await git(['branch', '-d', '--', branch]);
  return deleted.ok
    ? ({ _tag: 'Removed', branch: 'deleted' } as const)
    : kept(deleted.stderr.trim() || 'Git kept the local branch.');
};
