import { execFile as execFileCb } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { TurnId } from '../../src/shared/sessions/sessions.rpc';
import {
  captureRewindCheckpoint,
  executeRewindPlan,
  listRewindCheckpoints,
  prepareRewindPlan,
} from './rewind-checkpoints';

const execFile = promisify(execFileCb);

const git = async (cwd: string, args: ReadonlyArray<string>): Promise<string> => {
  const { stdout } = await execFile('git', [...args], { cwd, windowsHide: true });
  return stdout.trim();
};

const tempDirs: Array<string> = [];

const makeTempDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const initGitRepo = async (): Promise<string> => {
  const repo = await makeTempDir('spence-rewind-repo-');
  await git(repo, ['init', '-b', 'main']);
  await git(repo, ['config', 'user.email', 'test@spence.local']);
  await git(repo, ['config', 'user.name', 'Spence Test']);
  await git(repo, ['config', 'core.autocrlf', 'false']);
  await writeFile(path.join(repo, '.gitignore'), 'ignored.log\n', 'utf8');
  await writeFile(path.join(repo, 'a.txt'), 'initial-a\n', 'utf8');
  await writeFile(path.join(repo, 'b.txt'), 'initial-b\n', 'utf8');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Initial commit']);
  return repo;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  }
});

describe('rewind-checkpoints (real Git)', () => {
  it('captures, plans, and restores working tree, staging, commits, and preserves ignored files', async () => {
    const repo = await initGitRepo();
    const checkpointsDir = await makeTempDir('spence-rewind-cp-');
    const turn1 = TurnId.make('turn-1');

    // Pre-Turn state: staged change in a.txt, unstaged change in b.txt, untracked note.txt, ignored.log.
    await writeFile(path.join(repo, 'a.txt'), 'staged-a\n', 'utf8');
    await git(repo, ['add', 'a.txt']);
    await writeFile(path.join(repo, 'b.txt'), 'unstaged-b\n', 'utf8');
    await writeFile(path.join(repo, 'note.txt'), 'untracked-note\n', 'utf8');
    await writeFile(path.join(repo, 'ignored.log'), 'keep-me-v1\n', 'utf8');

    const cp = await captureRewindCheckpoint({
      checkpointsDir,
      turnId: turn1,
      transcriptSeq: 0,
      cwd: repo,
      now: 1000,
    });
    expect(cp).toBeDefined();

    const listed = await listRewindCheckpoints(checkpointsDir);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.available).toBe(true);
    expect(listed[0]?.kind).toBe('git');
    expect(listed[0]?.branch).toBe('main');

    // Simulate Agent work: modify a.txt, delete b.txt, create c.txt, commit, and update ignored.log.
    await writeFile(path.join(repo, 'a.txt'), 'agent-a\n', 'utf8');
    await rm(path.join(repo, 'b.txt'));
    await writeFile(path.join(repo, 'c.txt'), 'agent-c\n', 'utf8');
    await writeFile(path.join(repo, 'ignored.log'), 'keep-me-v2\n', 'utf8');
    await git(repo, ['add', 'a.txt', 'c.txt']);
    await git(repo, ['commit', '-m', 'Agent commit']);

    const plan = await prepareRewindPlan({
      checkpointsDir,
      turnId: turn1,
      cwd: repo,
      currentTranscriptLastSeq: 4,
    });
    expect(plan._tag).toBe('Ready');
    if (plan._tag !== 'Ready') return;

    expect(plan.commits).toHaveLength(1);
    expect(plan.commits[0]?.subject).toBe('Agent commit');
    expect(plan.files).toEqual([
      { path: 'a.txt', effect: 'Restore' },
      { path: 'b.txt', effect: 'Recreate' },
      { path: 'c.txt', effect: 'Remove' },
    ]);

    const result = await executeRewindPlan({
      checkpointsDir,
      turnId: turn1,
      token: plan.token,
      cwd: repo,
      currentTranscriptLastSeq: 4,
    });
    if (result._tag === 'Failed') throw new Error(result.detail);
    expect(result).toMatchObject({ _tag: 'Restored' });

    // Verify files, staging, HEAD, and ignored file preservation.
    expect(await readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('staged-a\n');
    expect(await readFile(path.join(repo, 'b.txt'), 'utf8')).toBe('unstaged-b\n');
    expect(await readFile(path.join(repo, 'note.txt'), 'utf8')).toBe('untracked-note\n');
    await expect(readFile(path.join(repo, 'c.txt'), 'utf8')).rejects.toThrow();
    expect(await readFile(path.join(repo, 'ignored.log'), 'utf8')).toBe('keep-me-v2\n');

    const headSubject = await git(repo, ['log', '-1', '--format=%s']);
    expect(headSubject).toBe('Initial commit');

    // a.txt must still be staged, b.txt unstaged, note.txt untracked.
    const stagedDiff = await git(repo, ['diff', '--cached', '--name-only']);
    expect(stagedDiff).toBe('a.txt');
    const unstagedDiff = await git(repo, ['diff', '--name-only']);
    expect(unstagedDiff).toBe('b.txt');

    // Checkpoint for turn1 was pruned after rewind.
    expect(await listRewindCheckpoints(checkpointsDir)).toHaveLength(0);
  });

  it('rejects executeRewindPlan with Stale when files change after prepareRewindPlan', async () => {
    const repo = await initGitRepo();
    const checkpointsDir = await makeTempDir('spence-rewind-stale-');
    const turn1 = TurnId.make('turn-1');

    await captureRewindCheckpoint({
      checkpointsDir,
      turnId: turn1,
      transcriptSeq: 0,
      cwd: repo,
      now: 1000,
    });

    await writeFile(path.join(repo, 'a.txt'), 'edit-1\n', 'utf8');
    const plan = await prepareRewindPlan({
      checkpointsDir,
      turnId: turn1,
      cwd: repo,
      currentTranscriptLastSeq: 2,
    });
    expect(plan._tag).toBe('Ready');
    if (plan._tag !== 'Ready') return;

    // External edit after preview.
    await writeFile(path.join(repo, 'a.txt'), 'edit-2\n', 'utf8');
    const result = await executeRewindPlan({
      checkpointsDir,
      turnId: turn1,
      token: plan.token,
      cwd: repo,
      currentTranscriptLastSeq: 2,
    });
    expect(result._tag).toBe('Rejected');
    if (result._tag === 'Rejected') expect(result.reason).toBe('Stale');
    expect(await readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('edit-2\n');
  });

  it('rejects rewind when a merge integration is in progress', async () => {
    const repo = await initGitRepo();
    const checkpointsDir = await makeTempDir('spence-rewind-merge-');
    const turn1 = TurnId.make('turn-1');

    await captureRewindCheckpoint({
      checkpointsDir,
      turnId: turn1,
      transcriptSeq: 0,
      cwd: repo,
      now: 1000,
    });
    await writeFile(
      path.join(repo, '.git', 'MERGE_HEAD'),
      '0000000000000000000000000000000000000000\n',
    );

    const plan = await prepareRewindPlan({
      checkpointsDir,
      turnId: turn1,
      cwd: repo,
      currentTranscriptLastSeq: 2,
    });
    expect(plan._tag).toBe('Rejected');
    if (plan._tag === 'Rejected') expect(plan.reason).toBe('IntegrationInProgress');
  });

  it('captures and restores non-Git folders', async () => {
    const folder = await makeTempDir('spence-rewind-nongit-');
    const checkpointsDir = await makeTempDir('spence-rewind-nongit-cp-');
    const turn1 = TurnId.make('turn-1');

    await writeFile(path.join(folder, 'hello.txt'), 'v1\n', 'utf8');
    await mkdir(path.join(folder, 'sub'), { recursive: true });
    await writeFile(path.join(folder, 'sub', 'keep.txt'), 'sub-v1\n', 'utf8');

    const cp = await captureRewindCheckpoint({
      checkpointsDir,
      turnId: turn1,
      transcriptSeq: 0,
      cwd: folder,
      now: 1000,
    });
    expect(cp?.snapshot._tag).toBe('files');

    await writeFile(path.join(folder, 'hello.txt'), 'v2\n', 'utf8');
    await rm(path.join(folder, 'sub', 'keep.txt'));
    await writeFile(path.join(folder, 'extra.txt'), 'created\n', 'utf8');

    const plan = await prepareRewindPlan({
      checkpointsDir,
      turnId: turn1,
      cwd: folder,
      currentTranscriptLastSeq: 2,
    });
    expect(plan._tag).toBe('Ready');
    if (plan._tag !== 'Ready') return;
    expect(plan.files).toEqual([
      { path: 'extra.txt', effect: 'Remove' },
      { path: 'hello.txt', effect: 'Restore' },
      { path: 'sub/keep.txt', effect: 'Recreate' },
    ]);

    const result = await executeRewindPlan({
      checkpointsDir,
      turnId: turn1,
      token: plan.token,
      cwd: folder,
      currentTranscriptLastSeq: 2,
    });
    if (result._tag === 'Failed') throw new Error(result.detail);
    expect(result).toMatchObject({ _tag: 'Restored' });
    expect(await readFile(path.join(folder, 'hello.txt'), 'utf8')).toBe('v1\n');
    expect(await readFile(path.join(folder, 'sub', 'keep.txt'), 'utf8')).toBe('sub-v1\n');
    await expect(readFile(path.join(folder, 'extra.txt'), 'utf8')).rejects.toThrow();
  });
});
