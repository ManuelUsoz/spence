import { execFile as execFileCb, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Timestamp } from '../../src/shared/projects/projects.rpc';
import {
  CheckpointId,
  type PlannedRewindCommit,
  type PlannedRewindFile,
  type RewindBranchChange,
  type RewindCheckpointSummary,
  type RewindFileEffect,
} from '../../src/shared/sessions/rewind.rpc';
import type { TurnId } from '../../src/shared/sessions/sessions.rpc';
import {
  buildGitEnv,
  detectActiveIntegration,
  GIT_MAX_BUFFER,
  realpathNative,
  resolveWorktreeContext,
  type GitWorktreeContext,
} from '../source-control/git-exec';

const execFile = promisify(execFileCb);

const INDEX_VERSION = 1;
const DEFAULT_CAPTURE_TIMEOUT_MS = 5_000;
const GIT_OP_TIMEOUT_MS = 30_000;
const MAX_NON_GIT_FILE_BYTES = 10 * 1024 * 1024;
const MAX_NON_GIT_TOTAL_BYTES = 100 * 1024 * 1024;
const NON_GIT_SKIP_DIRS = new Set(['.git', 'node_modules']);

export interface GitCheckpointSnapshot {
  readonly _tag: 'git';
  readonly toplevel: string;
  readonly branch?: string;
  readonly headSha?: string;
  readonly stagedTree: string;
  readonly workingTree: string;
  readonly packDir: string;
}

export interface FilesCheckpointSnapshot {
  readonly _tag: 'files';
  readonly snapshotDir: string;
}

export interface RewindCheckpointRecord {
  readonly id: CheckpointId;
  readonly turnId: TurnId;
  readonly boundary: 'beforeTurn';
  readonly createdAt: Timestamp;
  readonly transcriptSeq: number;
  readonly cwd: string;
  readonly snapshot: GitCheckpointSnapshot | FilesCheckpointSnapshot;
}

interface CheckpointIndexFile {
  readonly version: number;
  readonly checkpoints: ReadonlyArray<RewindCheckpointRecord>;
}

interface NonGitManifestEntry {
  readonly path: string;
  readonly kind: 'file' | 'symlink';
  readonly sha256?: string;
  readonly target?: string;
}

interface NonGitManifest {
  readonly version: number;
  readonly entries: ReadonlyArray<NonGitManifestEntry>;
}

export type RewindPlanOutcome =
  | {
      readonly _tag: 'Ready';
      readonly checkpoint: RewindCheckpointRecord;
      readonly token: string;
      readonly files: ReadonlyArray<PlannedRewindFile>;
      readonly commits: ReadonlyArray<PlannedRewindCommit>;
      readonly branchChange?: RewindBranchChange;
    }
  | {
      readonly _tag: 'Rejected';
      readonly reason:
        | 'NoCheckpoint'
        | 'CheckpointUnavailable'
        | 'IntegrationInProgress'
        | 'BranchCheckedOutElsewhere'
        | 'Unsupported';
      readonly detail: string;
    };

export type ExecuteRewindOutcome =
  | {
      readonly _tag: 'Restored';
      readonly checkpoint: RewindCheckpointRecord;
      readonly filesRestored: number;
      readonly commitsRewound: number;
    }
  | {
      readonly _tag: 'Rejected';
      readonly reason:
        | 'NoCheckpoint'
        | 'CheckpointUnavailable'
        | 'IntegrationInProgress'
        | 'BranchCheckedOutElsewhere'
        | 'Stale'
        | 'Unsupported';
      readonly detail: string;
    }
  | {
      readonly _tag: 'Failed';
      readonly detail: string;
    };

const sha256 = (value: string | Uint8Array): string =>
  createHash('sha256').update(value).digest('hex');

const isMissing = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  (error.code === 'ENOENT' || error.code === 'ENOTDIR');

const pathExists = async (target: string): Promise<boolean> => {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
};

const writeAtomicJson = async (file: string, value: unknown): Promise<void> => {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 6)}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temp, file);
};

const indexFilePath = (checkpointsDir: string): string => path.join(checkpointsDir, 'index.json');

export const readCheckpointIndex = async (
  checkpointsDir: string,
): Promise<ReadonlyArray<RewindCheckpointRecord>> => {
  try {
    const raw = await readFile(indexFilePath(checkpointsDir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<CheckpointIndexFile>;
    if (parsed.version !== INDEX_VERSION || !Array.isArray(parsed.checkpoints)) return [];
    return parsed.checkpoints;
  } catch {
    return [];
  }
};

const writeCheckpointIndex = async (
  checkpointsDir: string,
  checkpoints: ReadonlyArray<RewindCheckpointRecord>,
): Promise<void> => {
  const payload: CheckpointIndexFile = { version: INDEX_VERSION, checkpoints };
  await writeAtomicJson(indexFilePath(checkpointsDir), payload);
};

const formatAlternateDirs = (dirs: ReadonlyArray<string>): string =>
  dirs.map((dir) => JSON.stringify(dir)).join(process.platform === 'win32' ? ';' : ':');

const runGitRaw = async (
  executable: string,
  args: ReadonlyArray<string>,
  cwd: string,
  env: NodeJS.ProcessEnv,
  input?: string,
  timeoutMs = GIT_OP_TIMEOUT_MS,
): Promise<{ readonly stdout: string; readonly stderr: string }> => {
  const pending = execFile(executable, ['-c', 'core.fsmonitor=false', ...args], {
    cwd,
    env,
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: GIT_MAX_BUFFER,
  });
  if (input !== undefined && pending.child.stdin !== null) {
    pending.child.stdin.on('error', () => undefined);
    pending.child.stdin.end(input);
  }
  return pending;
};

const tryGitRaw = async (
  executable: string,
  args: ReadonlyArray<string>,
  cwd: string,
  env: NodeJS.ProcessEnv,
  input?: string,
  timeoutMs = GIT_OP_TIMEOUT_MS,
): Promise<string | undefined> => {
  try {
    const { stdout } = await runGitRaw(executable, args, cwd, env, input, timeoutMs);
    return stdout;
  } catch {
    return undefined;
  }
};

const resolvePathEnv = (pathEnv?: string): string =>
  pathEnv ?? process.env['PATH'] ?? process.env['Path'] ?? '';

interface LiveGitSnapshot {
  readonly branch?: string;
  readonly headSha?: string;
  readonly stagedTree: string;
  readonly workingTree: string;
  readonly scratchDir: string;
  readonly objectsDir: string;
  readonly cleanup: () => Promise<void>;
}

/** Captures the current staged and working tree SHAs into an isolated temp object store without touching the real index or running hooks/filters. */
const captureLiveGitTrees = async (
  ctx: GitWorktreeContext,
  pathEnv: string,
  extraAlternates: ReadonlyArray<string> = [],
  timeoutMs = GIT_OP_TIMEOUT_MS,
): Promise<LiveGitSnapshot> => {
  const baseEnv: NodeJS.ProcessEnv = {
    ...buildGitEnv(pathEnv),
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
  };
  const root = ctx.toplevelRealPath;
  const indexPath = (
    await runGitRaw(
      ctx.executable,
      ['rev-parse', '--path-format=absolute', '--git-path', 'index'],
      root,
      baseEnv,
      undefined,
      timeoutMs,
    )
  ).stdout.trimEnd();
  const objectPath = (
    await runGitRaw(
      ctx.executable,
      ['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
      root,
      baseEnv,
      undefined,
      timeoutMs,
    )
  ).stdout.trimEnd();

  const branchOut = await tryGitRaw(
    ctx.executable,
    ['symbolic-ref', '--quiet', '--short', 'HEAD'],
    root,
    baseEnv,
    undefined,
    timeoutMs,
  );
  const branch = branchOut !== undefined && branchOut.trim() !== '' ? branchOut.trim() : undefined;

  const headOut = await tryGitRaw(
    ctx.executable,
    ['rev-parse', '--verify', '--quiet', 'HEAD'],
    root,
    baseEnv,
    undefined,
    timeoutMs,
  );
  const headSha = headOut !== undefined && headOut.trim() !== '' ? headOut.trim() : undefined;

  const scratchDir = await mkdtemp(path.join(tmpdir(), 'spence-rewind-'));
  const cleanup = () =>
    rm(scratchDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  try {
    const tempIndex = path.join(scratchDir, 'index');
    const objectsDir = path.join(scratchDir, 'objects');
    await mkdir(objectsDir, { recursive: true });
    const env: NodeJS.ProcessEnv = {
      ...baseEnv,
      GIT_INDEX_FILE: tempIndex,
      GIT_OBJECT_DIRECTORY: objectsDir,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: formatAlternateDirs([objectPath, ...extraAlternates]),
    };

    await copyFile(indexPath, tempIndex).catch((error: unknown) =>
      isMissing(error) ? undefined : Promise.reject(error),
    );

    const lsOut = (
      await runGitRaw(ctx.executable, ['ls-files', '-v', '-z'], root, env, undefined, timeoutMs)
    ).stdout;
    const indexEntries = lsOut.split('\0');
    const assumed = indexEntries
      .filter((entry) => /^[a-z] /.test(entry))
      .map((entry) => entry.slice(2));
    const skipped = indexEntries
      .filter((entry) => /^[Ss] /.test(entry))
      .map((entry) => entry.slice(2));
    const presentSkipped: string[] = [];
    for (const file of skipped) {
      const info = await lstat(path.join(root, file)).catch((error: unknown) =>
        isMissing(error) ? undefined : Promise.reject(error),
      );
      if (info !== undefined) presentSkipped.push(file);
    }

    const noHooks = ['-c', `core.hooksPath=${path.join(scratchDir, 'no-hooks')}`];
    if (assumed.length > 0) {
      await runGitRaw(
        ctx.executable,
        [...noHooks, 'update-index', '--no-assume-unchanged', '-z', '--stdin'],
        root,
        env,
        `${assumed.join('\0')}\0`,
        timeoutMs,
      );
    }
    if (presentSkipped.length > 0) {
      await runGitRaw(
        ctx.executable,
        [...noHooks, 'update-index', '--no-skip-worktree', '-z', '--stdin'],
        root,
        env,
        `${presentSkipped.join('\0')}\0`,
        timeoutMs,
      );
    }

    const stagedTree = (
      await runGitRaw(ctx.executable, [...noHooks, 'write-tree'], root, env, undefined, timeoutMs)
    ).stdout.trim();

    const configKeys = (
      await runGitRaw(
        ctx.executable,
        ['config', '--null', '--name-only', '--list'],
        root,
        baseEnv,
        undefined,
        timeoutMs,
      )
    ).stdout.split('\0');
    const filters = new Set(
      configKeys.flatMap((key) => /^filter\.(.+)\.(clean|process|required)$/i.exec(key)?.[1] ?? []),
    );
    const filterOverrides = [...filters].flatMap((name) => [
      '-c',
      `filter.${name}.clean=`,
      '-c',
      `filter.${name}.process=`,
      '-c',
      `filter.${name}.required=false`,
    ]);

    await runGitRaw(
      ctx.executable,
      [
        ...noHooks,
        ...filterOverrides,
        'add',
        ...(presentSkipped.length === 0 ? [] : ['--sparse']),
        '--all',
        '--',
        ':/',
      ],
      root,
      env,
      undefined,
      timeoutMs,
    );
    const workingTree = (
      await runGitRaw(ctx.executable, [...noHooks, 'write-tree'], root, env, undefined, timeoutMs)
    ).stdout.trim();

    return {
      ...(branch === undefined ? {} : { branch }),
      ...(headSha === undefined ? {} : { headSha }),
      stagedTree,
      workingTree,
      scratchDir,
      objectsDir,
      cleanup,
    };
  } catch (error) {
    await cleanup().catch(() => undefined);
    return Promise.reject(error);
  }
};

/** Retains all Git objects reachable from `stagedTree` and `workingTree` into `destPackDir`. */
const retainGitPack = async (
  ctx: GitWorktreeContext,
  pathEnv: string,
  objectsDir: string,
  stagedTree: string,
  workingTree: string,
  destPackDir: string,
  timeoutMs = GIT_OP_TIMEOUT_MS,
): Promise<void> => {
  const baseEnv: NodeJS.ProcessEnv = {
    ...buildGitEnv(pathEnv),
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
  };
  const objectPath = (
    await runGitRaw(
      ctx.executable,
      ['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
      ctx.toplevelRealPath,
      baseEnv,
      undefined,
      timeoutMs,
    )
  ).stdout.trimEnd();
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    GIT_OBJECT_DIRECTORY: objectsDir,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: formatAlternateDirs([objectPath]),
  };
  const parent = path.dirname(destPackDir);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(path.join(parent, '.pending-'));
  try {
    const packSubdir = path.join(staging, 'pack');
    await mkdir(packSubdir, { recursive: true });
    await runGitRaw(
      ctx.executable,
      ['pack-objects', '--revs', path.join(packSubdir, 'checkpoint')],
      ctx.toplevelRealPath,
      env,
      `${stagedTree}\n${workingTree}\n`,
      timeoutMs,
    );
    await rename(staging, destPackDir);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
};

/** Unpacks all objects reachable from `treeSha` (using `packDir` as alternate) into the repo's real `.git/objects`. */
const unpackTreeIntoRepo = async (
  ctx: GitWorktreeContext,
  pathEnv: string,
  packDir: string,
  treeSha: string,
): Promise<void> => {
  const baseEnv: NodeJS.ProcessEnv = {
    ...buildGitEnv(pathEnv),
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
  };
  const objectPath = (
    await runGitRaw(
      ctx.executable,
      ['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
      ctx.toplevelRealPath,
      baseEnv,
    )
  ).stdout.trimEnd();
  const packEnv: NodeJS.ProcessEnv = {
    ...baseEnv,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: formatAlternateDirs([packDir]),
  };
  const unpackEnv: NodeJS.ProcessEnv = {
    ...baseEnv,
    GIT_OBJECT_DIRECTORY: objectPath,
  };

  await new Promise<void>((resolve, reject) => {
    const packer = spawn(
      ctx.executable,
      ['-c', 'core.fsmonitor=false', 'pack-objects', '--revs', '--stdout'],
      {
        cwd: ctx.toplevelRealPath,
        env: packEnv,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    const unpacker = spawn(ctx.executable, ['-c', 'core.fsmonitor=false', 'unpack-objects', '-q'], {
      cwd: ctx.toplevelRealPath,
      env: unpackEnv,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stderr = '';
    packer.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    unpacker.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    packer.stdout.pipe(unpacker.stdin);
    packer.stdin.on('error', () => undefined);
    packer.stdin.end(`${treeSha}\n`);

    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    packer.on('error', fail);
    unpacker.on('error', fail);
    unpacker.on('close', (code) => {
      if (settled) return;
      if (code === 0) {
        settled = true;
        resolve();
      } else {
        fail(`git unpack-objects failed (${String(code)}): ${stderr.trim()}`);
      }
    });
  });
};

const walkNonGitFolder = async (
  root: string,
): Promise<{
  readonly entries: ReadonlyArray<NonGitManifestEntry>;
  readonly blobs: ReadonlyMap<string, Buffer>;
} | null> => {
  const entries: Array<NonGitManifestEntry> = [];
  const blobs = new Map<string, Buffer>();
  let totalBytes = 0;

  const visit = async (relDir: string): Promise<boolean> => {
    const absDir = relDir === '' ? root : path.join(root, relDir);
    const items = await readdir(absDir, { withFileTypes: true });
    for (const item of items) {
      if (NON_GIT_SKIP_DIRS.has(item.name)) continue;
      const rel = relDir === '' ? item.name : `${relDir}/${item.name}`;
      const abs = path.join(root, rel);
      const info = await lstat(abs);
      if (info.isDirectory()) {
        const ok = await visit(rel);
        if (!ok) return false;
      } else if (info.isSymbolicLink()) {
        const target = await readlink(abs);
        entries.push({ path: rel, kind: 'symlink', target });
      } else if (info.isFile()) {
        if (info.size > MAX_NON_GIT_FILE_BYTES) return false;
        totalBytes += info.size;
        if (totalBytes > MAX_NON_GIT_TOTAL_BYTES) return false;
        const content = await readFile(abs);
        const hash = sha256(content);
        blobs.set(hash, content);
        entries.push({ path: rel, kind: 'file', sha256: hash });
      }
    }
    return true;
  };

  const ok = await visit('');
  if (!ok) return null;
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return { entries, blobs };
};

const manifestHash = (entries: ReadonlyArray<NonGitManifestEntry>): string =>
  sha256(JSON.stringify(entries));

/** Captures a `beforeTurn` checkpoint for `cwd` and records it in `checkpointsDir/index.json`. */
export const captureRewindCheckpoint = async (options: {
  readonly checkpointsDir: string;
  readonly turnId: TurnId;
  readonly transcriptSeq: number;
  readonly cwd: string;
  readonly now: number;
  readonly gitExecutable?: string | null;
  readonly pathEnv?: string;
  readonly timeoutMs?: number;
}): Promise<RewindCheckpointRecord | undefined> => {
  const pathEnv = resolvePathEnv(options.pathEnv);
  const timeoutMs = options.timeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS;
  const id = CheckpointId.make(randomUUID());

  const ctx = await resolveWorktreeContext(options.cwd, options.gitExecutable ?? 'git', pathEnv);
  if (ctx._tag === 'Available') {
    const live = await captureLiveGitTrees(ctx, pathEnv, [], timeoutMs);
    try {
      const packRel = path.join('packs', id);
      const packAbs = path.join(options.checkpointsDir, packRel);
      await retainGitPack(
        ctx,
        pathEnv,
        live.objectsDir,
        live.stagedTree,
        live.workingTree,
        packAbs,
        timeoutMs,
      );
      const record: RewindCheckpointRecord = {
        id,
        turnId: options.turnId,
        boundary: 'beforeTurn',
        createdAt: Timestamp.make(options.now),
        transcriptSeq: options.transcriptSeq,
        cwd: options.cwd,
        snapshot: {
          _tag: 'git',
          toplevel: ctx.toplevelRealPath,
          ...(live.branch === undefined ? {} : { branch: live.branch }),
          ...(live.headSha === undefined ? {} : { headSha: live.headSha }),
          stagedTree: live.stagedTree,
          workingTree: live.workingTree,
          packDir: packRel,
        },
      };
      const existing = await readCheckpointIndex(options.checkpointsDir);
      await writeCheckpointIndex(options.checkpointsDir, [...existing, record]);
      return record;
    } finally {
      await live.cleanup();
    }
  }

  if (ctx._tag !== 'NonGit') return undefined;

  const walked = await walkNonGitFolder(options.cwd);
  if (walked === null) return undefined;
  const snapshotRel = path.join('files', id);
  const snapshotAbs = path.join(options.checkpointsDir, snapshotRel);
  const blobsAbs = path.join(snapshotAbs, 'blobs');
  await mkdir(blobsAbs, { recursive: true });
  for (const [hash, bytes] of walked.blobs) {
    const dest = path.join(blobsAbs, hash);
    if (!(await pathExists(dest))) {
      await writeFile(dest, bytes);
    }
  }
  const manifest: NonGitManifest = { version: 1, entries: walked.entries };
  await writeAtomicJson(path.join(snapshotAbs, 'manifest.json'), manifest);
  const record: RewindCheckpointRecord = {
    id,
    turnId: options.turnId,
    boundary: 'beforeTurn',
    createdAt: Timestamp.make(options.now),
    transcriptSeq: options.transcriptSeq,
    cwd: options.cwd,
    snapshot: { _tag: 'files', snapshotDir: snapshotRel },
  };
  const existing = await readCheckpointIndex(options.checkpointsDir);
  await writeCheckpointIndex(options.checkpointsDir, [...existing, record]);
  return record;
};

/** Checks whether a checkpoint's on-disk data is still present. */
const isCheckpointDataAvailable = async (
  checkpointsDir: string,
  record: RewindCheckpointRecord,
): Promise<boolean> => {
  if (record.snapshot._tag === 'git') {
    const packAbs = path.join(checkpointsDir, record.snapshot.packDir, 'pack');
    return pathExists(packAbs);
  }
  const manifestAbs = path.join(checkpointsDir, record.snapshot.snapshotDir, 'manifest.json');
  return pathExists(manifestAbs);
};

export const listRewindCheckpoints = async (
  checkpointsDir: string,
): Promise<ReadonlyArray<RewindCheckpointSummary>> => {
  const records = await readCheckpointIndex(checkpointsDir);
  const summaries: Array<RewindCheckpointSummary> = [];
  for (const record of records) {
    const available = await isCheckpointDataAvailable(checkpointsDir, record);
    summaries.push({
      id: record.id,
      turnId: record.turnId,
      boundary: record.boundary,
      createdAt: record.createdAt,
      kind: record.snapshot._tag,
      ...(record.snapshot._tag === 'git' && record.snapshot.headSha !== undefined
        ? { headSha: record.snapshot.headSha.slice(0, 7) }
        : {}),
      ...(record.snapshot._tag === 'git' && record.snapshot.branch !== undefined
        ? { branch: record.snapshot.branch }
        : {}),
      available,
    });
  }
  return summaries;
};

/** Checks whether `branch` is currently checked out in a different worktree than `currentToplevel`. */
const isBranchCheckedOutElsewhere = async (
  ctx: GitWorktreeContext,
  pathEnv: string,
  branch: string,
): Promise<boolean> => {
  const env = buildGitEnv(pathEnv);
  const out = await tryGitRaw(
    ctx.executable,
    ['worktree', 'list', '--porcelain'],
    ctx.toplevelRealPath,
    env,
  );
  if (out === undefined) return false;
  const blocks = out.split(/\r?\n\r?\n/);
  const targetRef = `refs/heads/${branch}`;
  for (const block of blocks) {
    let wtPath: string | undefined;
    let wtBranch: string | undefined;
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) wtPath = line.slice('worktree '.length).trim();
      else if (line.startsWith('branch ')) wtBranch = line.slice('branch '.length).trim();
    }
    if (wtBranch === targetRef && wtPath !== undefined) {
      const realWt = await realpathNative(wtPath).catch(() => wtPath);
      if (realWt !== ctx.toplevelRealPath) return true;
    }
  }
  return false;
};

const parseDiffNameStatus = (output: string): ReadonlyArray<PlannedRewindFile> => {
  const parts = output.split('\0').filter((part) => part !== '');
  const files: Array<PlannedRewindFile> = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const status = parts[i];
    const filePath = parts[i + 1];
    if (status === undefined || filePath === undefined) continue;
    const effect: RewindFileEffect = status.startsWith('D')
      ? 'Remove'
      : status.startsWith('A')
        ? 'Recreate'
        : 'Restore';
    files.push({ path: filePath, effect });
  }
  return files;
};

const listCommitsBetween = async (
  ctx: GitWorktreeContext,
  pathEnv: string,
  fromSha: string | undefined,
  toSha: string | undefined,
): Promise<ReadonlyArray<PlannedRewindCommit>> => {
  if (toSha === undefined || toSha === fromSha) return [];
  const env = buildGitEnv(pathEnv);
  const range = fromSha === undefined ? toSha : `${fromSha}..${toSha}`;
  const out = await tryGitRaw(
    ctx.executable,
    ['log', '--format=%H%x00%h%x00%s%x1e', range],
    ctx.toplevelRealPath,
    env,
  );
  if (out === undefined || out.trim() === '') return [];
  const commits: Array<PlannedRewindCommit> = [];
  for (const record of out.split('\x1e')) {
    const trimmed = record.replace(/^\r?\n/, '');
    if (trimmed === '') continue;
    const [sha, shortSha, subject] = trimmed.split('\0');
    if (sha === undefined || shortSha === undefined || subject === undefined) continue;
    commits.push({ sha, shortSha, subject });
  }
  return commits;
};

/** Computes what rewinding to `turnId` would affect, without mutating anything. */
export const prepareRewindPlan = async (options: {
  readonly checkpointsDir: string;
  readonly turnId: TurnId;
  readonly cwd: string;
  readonly currentTranscriptLastSeq: number;
  readonly gitExecutable?: string | null;
  readonly pathEnv?: string;
}): Promise<RewindPlanOutcome> => {
  const pathEnv = resolvePathEnv(options.pathEnv);
  const records = await readCheckpointIndex(options.checkpointsDir);
  const checkpoint = records.find((item) => item.turnId === options.turnId);
  if (checkpoint === undefined) {
    return {
      _tag: 'Rejected',
      reason: 'NoCheckpoint',
      detail: 'No rewind checkpoint was recorded for this Turn.',
    };
  }
  if (!(await isCheckpointDataAvailable(options.checkpointsDir, checkpoint))) {
    return {
      _tag: 'Rejected',
      reason: 'CheckpointUnavailable',
      detail: 'The saved checkpoint data is no longer available on disk.',
    };
  }

  if (checkpoint.snapshot._tag === 'git') {
    const ctx = await resolveWorktreeContext(options.cwd, options.gitExecutable ?? 'git', pathEnv);
    if (ctx._tag !== 'Available') {
      return {
        _tag: 'Rejected',
        reason: 'Unsupported',
        detail: ctx.detail,
      };
    }
    if ((await detectActiveIntegration(ctx.gitDirRealPath)) !== 'None') {
      return {
        _tag: 'Rejected',
        reason: 'IntegrationInProgress',
        detail: 'A merge, rebase, or cherry-pick is in progress. Finish or abort it first.',
      };
    }

    const packAbs = path.join(options.checkpointsDir, checkpoint.snapshot.packDir);
    const baseEnv: NodeJS.ProcessEnv = {
      ...buildGitEnv(pathEnv),
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_NO_LAZY_FETCH: '1',
    };

    // Verify checkpoint HEAD commit still exists if recorded.
    if (checkpoint.snapshot.headSha !== undefined) {
      const headOk = await tryGitRaw(
        ctx.executable,
        ['cat-file', '-e', `${checkpoint.snapshot.headSha}^{commit}`],
        ctx.toplevelRealPath,
        baseEnv,
      );
      if (headOk === undefined) {
        return {
          _tag: 'Rejected',
          reason: 'CheckpointUnavailable',
          detail: 'The checkpoint commit is no longer present in the Git repository.',
        };
      }
    }

    const live = await captureLiveGitTrees(ctx, pathEnv, [packAbs]);
    try {
      const objectPath = (
        await runGitRaw(
          ctx.executable,
          ['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
          ctx.toplevelRealPath,
          baseEnv,
        )
      ).stdout.trimEnd();
      const diffEnv: NodeJS.ProcessEnv = {
        ...baseEnv,
        GIT_OBJECT_DIRECTORY: live.objectsDir,
        GIT_ALTERNATE_OBJECT_DIRECTORIES: formatAlternateDirs([objectPath, packAbs]),
      };

      // Verify checkpoint trees are readable.
      const treesOk = await tryGitRaw(
        ctx.executable,
        ['cat-file', '-e', `${checkpoint.snapshot.workingTree}^{tree}`],
        ctx.toplevelRealPath,
        diffEnv,
      );
      if (treesOk === undefined) {
        return {
          _tag: 'Rejected',
          reason: 'CheckpointUnavailable',
          detail: 'The checkpoint tree snapshot is incomplete or corrupted.',
        };
      }

      // Check branch switch constraint.
      let branchChange: RewindBranchChange | undefined;
      if (checkpoint.snapshot.branch !== undefined && live.branch !== checkpoint.snapshot.branch) {
        if (await isBranchCheckedOutElsewhere(ctx, pathEnv, checkpoint.snapshot.branch)) {
          return {
            _tag: 'Rejected',
            reason: 'BranchCheckedOutElsewhere',
            detail: `Branch "${checkpoint.snapshot.branch}" is currently checked out in another Worktree.`,
          };
        }
        branchChange = {
          from: live.branch ?? live.headSha?.slice(0, 7) ?? 'HEAD',
          to: checkpoint.snapshot.branch,
        };
      }

      const workingDiffOut = (
        await runGitRaw(
          ctx.executable,
          [
            'diff-tree',
            '-r',
            '-z',
            '--name-status',
            '--no-renames',
            live.workingTree,
            checkpoint.snapshot.workingTree,
          ],
          ctx.toplevelRealPath,
          diffEnv,
        )
      ).stdout;
      const workingFiles = parseDiffNameStatus(workingDiffOut);
      const fileMap = new Map<string, PlannedRewindFile>(
        workingFiles.map((file) => [file.path, file]),
      );

      if (live.stagedTree !== checkpoint.snapshot.stagedTree) {
        const stagedDiffOut = (
          await runGitRaw(
            ctx.executable,
            [
              'diff-tree',
              '-r',
              '-z',
              '--name-status',
              '--no-renames',
              live.stagedTree,
              checkpoint.snapshot.stagedTree,
            ],
            ctx.toplevelRealPath,
            diffEnv,
          )
        ).stdout;
        for (const stagedFile of parseDiffNameStatus(stagedDiffOut)) {
          if (!fileMap.has(stagedFile.path)) {
            fileMap.set(stagedFile.path, { path: stagedFile.path, effect: 'Restore' });
          }
        }
      }

      const files = [...fileMap.values()].sort((a, b) => a.path.localeCompare(b.path));
      const commits = await listCommitsBetween(
        ctx,
        pathEnv,
        checkpoint.snapshot.headSha,
        live.headSha,
      );
      const token = sha256(
        [
          checkpoint.id,
          String(checkpoint.transcriptSeq),
          String(options.currentTranscriptLastSeq),
          live.branch ?? '',
          live.headSha ?? '',
          live.stagedTree,
          live.workingTree,
        ].join('\0'),
      );

      return {
        _tag: 'Ready',
        checkpoint,
        token,
        files,
        commits,
        ...(branchChange === undefined ? {} : { branchChange }),
      };
    } finally {
      await live.cleanup();
    }
  }

  // Non-Git folder checkpoint.
  const manifestAbs = path.join(
    options.checkpointsDir,
    checkpoint.snapshot.snapshotDir,
    'manifest.json',
  );
  const savedManifest = JSON.parse(await readFile(manifestAbs, 'utf8')) as NonGitManifest;
  const current = await walkNonGitFolder(options.cwd);
  if (current === null) {
    return {
      _tag: 'Rejected',
      reason: 'Unsupported',
      detail: 'Folder exceeds non-Git rewind size limits.',
    };
  }
  const savedByPath = new Map(savedManifest.entries.map((entry) => [entry.path, entry]));
  const currentByPath = new Map(current.entries.map((entry) => [entry.path, entry]));
  const files: Array<PlannedRewindFile> = [];

  for (const [rel, cur] of currentByPath) {
    const saved = savedByPath.get(rel);
    if (saved === undefined) {
      files.push({ path: rel, effect: 'Remove' });
    } else if (
      saved.kind !== cur.kind ||
      saved.sha256 !== cur.sha256 ||
      saved.target !== cur.target
    ) {
      files.push({ path: rel, effect: 'Restore' });
    }
  }
  for (const [rel] of savedByPath) {
    if (!currentByPath.has(rel)) {
      files.push({ path: rel, effect: 'Recreate' });
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));

  const token = sha256(
    [
      checkpoint.id,
      String(checkpoint.transcriptSeq),
      String(options.currentTranscriptLastSeq),
      manifestHash(current.entries),
    ].join('\0'),
  );
  return {
    _tag: 'Ready',
    checkpoint,
    token,
    files,
    commits: [],
  };
};

const removeEmptyParents = async (filePath: string, stopAt: string): Promise<void> => {
  let dir = path.dirname(filePath);
  const normStop = path.resolve(stopAt);
  while (path.resolve(dir) !== normStop && path.resolve(dir).startsWith(normStop)) {
    try {
      const remaining = await readdir(dir);
      if (remaining.length > 0) break;
      await rm(dir, { recursive: false });
      dir = path.dirname(dir);
    } catch {
      break;
    }
  }
};

/** Executes a confirmed rewind: verifies token, restores Git/files, prunes obsolete checkpoints. */
export const executeRewindPlan = async (options: {
  readonly checkpointsDir: string;
  readonly turnId: TurnId;
  readonly token: string;
  readonly cwd: string;
  readonly currentTranscriptLastSeq: number;
  readonly gitExecutable?: string | null;
  readonly pathEnv?: string;
}): Promise<ExecuteRewindOutcome> => {
  const pathEnv = resolvePathEnv(options.pathEnv);
  const plan = await prepareRewindPlan(options);
  if (plan._tag === 'Rejected') return plan;
  if (plan.token !== options.token) {
    return {
      _tag: 'Rejected',
      reason: 'Stale',
      detail: 'Files, commits, or the conversation changed after the rewind preview. Review again.',
    };
  }

  const { checkpoint, files, commits } = plan;
  const recoveryDir = path.join(options.checkpointsDir, `recovery-${randomUUID().slice(0, 8)}`);

  try {
    if (checkpoint.snapshot._tag === 'git') {
      const ctx = await resolveWorktreeContext(
        options.cwd,
        options.gitExecutable ?? 'git',
        pathEnv,
      );
      if (ctx._tag !== 'Available') {
        return { _tag: 'Rejected', reason: 'Unsupported', detail: ctx.detail };
      }
      const root = ctx.toplevelRealPath;
      const packAbs = path.join(options.checkpointsDir, checkpoint.snapshot.packDir);
      const baseEnv: NodeJS.ProcessEnv = {
        ...buildGitEnv(pathEnv),
        GIT_NO_REPLACE_OBJECTS: '1',
        GIT_NO_LAZY_FETCH: '1',
      };

      // Save temporary pre-rewind recovery pack before mutating.
      const preLive = await captureLiveGitTrees(ctx, pathEnv, []);
      try {
        await retainGitPack(
          ctx,
          pathEnv,
          preLive.objectsDir,
          preLive.stagedTree,
          preLive.workingTree,
          recoveryDir,
        );
      } finally {
        await preLive.cleanup();
      }

      // 1. Restore HEAD / branch pointer.
      if (checkpoint.snapshot.branch !== undefined) {
        if (checkpoint.snapshot.headSha !== undefined) {
          const curBranch = (
            await tryGitRaw(
              ctx.executable,
              ['symbolic-ref', '--quiet', '--short', 'HEAD'],
              root,
              baseEnv,
            )
          )?.trim();
          if (curBranch === checkpoint.snapshot.branch) {
            await runGitRaw(
              ctx.executable,
              ['reset', '--hard', checkpoint.snapshot.headSha],
              root,
              baseEnv,
            );
          } else {
            await runGitRaw(
              ctx.executable,
              ['checkout', '-B', checkpoint.snapshot.branch, checkpoint.snapshot.headSha],
              root,
              baseEnv,
            );
          }
        } else {
          await runGitRaw(
            ctx.executable,
            ['symbolic-ref', 'HEAD', `refs/heads/${checkpoint.snapshot.branch}`],
            root,
            baseEnv,
          );
        }
      } else if (checkpoint.snapshot.headSha !== undefined) {
        await runGitRaw(
          ctx.executable,
          ['checkout', '--detach', '--force', checkpoint.snapshot.headSha],
          root,
          baseEnv,
        );
      }

      // 2. Delete files that were created after the checkpoint (preserves .gitignored files).
      for (const file of files) {
        if (file.effect === 'Remove') {
          const abs = path.join(root, file.path);
          await rm(abs, { recursive: true, force: true });
          await removeEmptyParents(abs, root);
        }
      }

      // 3. Checkout working tree files from checkpoint.workingTree using an isolated temp index.
      const toCheckout = files.filter((f) => f.effect === 'Restore' || f.effect === 'Recreate');
      if (toCheckout.length > 0) {
        const scratch = await mkdtemp(path.join(tmpdir(), 'spence-rewind-restore-'));
        try {
          const objectPath = (
            await runGitRaw(
              ctx.executable,
              ['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
              root,
              baseEnv,
            )
          ).stdout.trimEnd();
          const restoreEnv: NodeJS.ProcessEnv = {
            ...baseEnv,
            GIT_INDEX_FILE: path.join(scratch, 'index'),
            GIT_ALTERNATE_OBJECT_DIRECTORIES: formatAlternateDirs([objectPath, packAbs]),
          };
          const noHooks = ['-c', `core.hooksPath=${path.join(scratch, 'no-hooks')}`];
          await runGitRaw(
            ctx.executable,
            [...noHooks, 'read-tree', checkpoint.snapshot.workingTree],
            root,
            restoreEnv,
          );
          await runGitRaw(
            ctx.executable,
            [...noHooks, '-c', 'core.autocrlf=false', 'checkout-index', '--force', '--stdin', '-z'],
            root,
            restoreEnv,
            `${toCheckout.map((f) => f.path).join('\0')}\0`,
          );
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      }

      // 4. Unpack stagedTree objects into .git/objects and reset real index to exact staged state.
      await unpackTreeIntoRepo(ctx, pathEnv, packAbs, checkpoint.snapshot.stagedTree);
      await runGitRaw(
        ctx.executable,
        ['read-tree', '--reset', checkpoint.snapshot.stagedTree],
        root,
        baseEnv,
      );
    } else {
      // Non-Git restoration.
      const snapshotAbs = path.join(options.checkpointsDir, checkpoint.snapshot.snapshotDir);
      const manifestAbs = path.join(snapshotAbs, 'manifest.json');
      const savedManifest = JSON.parse(await readFile(manifestAbs, 'utf8')) as NonGitManifest;
      const savedByPath = new Map(savedManifest.entries.map((entry) => [entry.path, entry]));

      for (const file of files) {
        const abs = path.join(options.cwd, file.path);
        if (file.effect === 'Remove') {
          await rm(abs, { recursive: true, force: true });
          await removeEmptyParents(abs, options.cwd);
        } else {
          const entry = savedByPath.get(file.path);
          if (entry === undefined) continue;
          await mkdir(path.dirname(abs), { recursive: true });
          await unlink(abs).catch(() => undefined);
          if (entry.kind === 'symlink' && entry.target !== undefined) {
            await symlink(entry.target, abs);
          } else if (entry.kind === 'file' && entry.sha256 !== undefined) {
            await copyFile(path.join(snapshotAbs, 'blobs', entry.sha256), abs);
          }
        }
      }
    }

    // Prune checkpoints at or after the rewound boundary.
    const all = await readCheckpointIndex(options.checkpointsDir);
    const kept: Array<RewindCheckpointRecord> = [];
    for (const item of all) {
      if (item.transcriptSeq < checkpoint.transcriptSeq) {
        kept.push(item);
      } else {
        const dirToDrop =
          item.snapshot._tag === 'git' ? item.snapshot.packDir : item.snapshot.snapshotDir;
        await rm(path.join(options.checkpointsDir, dirToDrop), { recursive: true, force: true });
      }
    }
    await writeCheckpointIndex(options.checkpointsDir, kept);

    // Durable completion: remove temporary pre-rewind recovery.
    await rm(recoveryDir, { recursive: true, force: true });

    return {
      _tag: 'Restored',
      checkpoint,
      filesRestored: files.length,
      commitsRewound: commits.length,
    };
  } catch (error) {
    return {
      _tag: 'Failed',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};
