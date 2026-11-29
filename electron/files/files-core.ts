import { open, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { runGit } from '../source-control/git-exec';

export type FolderEntryKind = 'Dir' | 'File' | 'Symlink' | 'Other';

export interface FolderEntry {
  readonly name: string;
  readonly kind: FolderEntryKind;
  /** Matched by .gitignore (always false outside a repository). */
  readonly ignored: boolean;
}

export type FolderListing =
  | {
      readonly _tag: 'Listing';
      readonly entries: ReadonlyArray<FolderEntry>;
      readonly truncated: boolean;
    }
  | { readonly _tag: 'Invalid'; readonly detail: string }
  | { readonly _tag: 'Missing'; readonly detail: string };

export type TextFile =
  | { readonly _tag: 'Text'; readonly content: string; readonly size: number }
  | {
      readonly _tag: 'NoPreview';
      readonly reason: 'Binary' | 'TooLarge' | 'NotFile' | 'Unreadable' | 'Missing';
    }
  | { readonly _tag: 'Invalid'; readonly detail: string };

export type FileSearchResult =
  | {
      readonly _tag: 'Matches';
      readonly paths: ReadonlyArray<string>;
      readonly truncated: boolean;
    }
  | { readonly _tag: 'Missing'; readonly detail: string };

export const MAX_LISTED_ENTRIES = 2_000;
export const MAX_TEXT_BYTES = 1024 * 1024;
export const MAX_SEARCH_RESULTS = 40;
export const MAX_SEARCH_WALK_FILES = 10_000;
const BINARY_PROBE_BYTES = 8_000;

/** `.git` in any letter case: Windows and macOS folders do not tell them apart. */
const isGitFolder = (segment: string): boolean => segment.toLowerCase() === '.git';

const sameOrInside = (root: string, target: string): boolean => {
  const a = process.platform === 'win32' ? root.toLowerCase() : root;
  const b = process.platform === 'win32' ? target.toLowerCase() : target;
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
};

type Resolved =
  | { readonly ok: true; readonly full: string; readonly root: string }
  | {
      readonly ok: false;
      readonly result: { readonly _tag: 'Invalid' | 'Missing'; readonly detail: string };
    };

/**
 * Turns a path relative to the Session's folder into a real path inside it. Refuses an absolute path, `..`, `.git`
 * and anything a symbolic link leads out of the folder.
 */
const resolveInside = async (folder: string, relative: string): Promise<Resolved> => {
  const invalid = (detail: string): Resolved => ({
    ok: false,
    result: { _tag: 'Invalid', detail },
  });
  if (relative.includes('\0') || relative.includes('\\') || /^([A-Za-z]:|\/)/.test(relative)) {
    return invalid('The path must be relative to the Session folder.');
  }
  const segments = relative.split('/').filter((segment) => segment.length > 0 && segment !== '.');
  if (segments.some((segment) => segment === '..')) return invalid('The path leaves the folder.');
  if (segments.some(isGitFolder)) return invalid('The .git folder is not shown.');
  let root: string;
  try {
    root = await realpath(folder);
  } catch {
    return { ok: false, result: { _tag: 'Missing', detail: 'The Session folder does not exist.' } };
  }
  const joined = path.join(root, ...segments);
  let full: string;
  try {
    full = await realpath(joined);
  } catch {
    return { ok: false, result: { _tag: 'Missing', detail: `${relative || '.'} does not exist.` } };
  }
  if (!sameOrInside(root, full)) return invalid('The path leaves the folder.');
  // A symbolic link can lead to .git without naming it.
  const inside = path.relative(root, full).split(path.sep);
  if (inside.some(isGitFolder)) return invalid('The .git folder is not shown.');
  return { ok: true, full, root };
};

const ignoredNames = async (
  root: string,
  relativeDir: string,
  entries: ReadonlyArray<{ name: string; kind: FolderEntryKind }>,
  gitExecutable: string | null,
  pathEnv: string,
): Promise<Set<string>> => {
  if (gitExecutable === null || entries.length === 0) return new Set();
  const asked = entries.map((entry) => {
    const base = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
    return entry.kind === 'Dir' ? `${base}/` : base;
  });
  const result = await runGit(
    gitExecutable,
    ['check-ignore', '-z', '--stdin'],
    root,
    pathEnv,
    asked.join('\0'),
  );
  // Exit 1 means nothing matched and 128 means not a repository: both leave stdout empty.
  const ignored = new Set(result.stdout.split('\0').filter((item) => item.length > 0));
  const out = new Set<string>();
  entries.forEach((entry, index) => {
    const question = asked[index] ?? '';
    if (ignored.has(question) || ignored.has(question.replace(/\/$/, ''))) out.add(entry.name);
  });
  return out;
};

const kindOf = (entry: {
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}): FolderEntryKind =>
  entry.isDirectory()
    ? 'Dir'
    : entry.isFile()
      ? 'File'
      : entry.isSymbolicLink()
        ? 'Symlink'
        : 'Other';

/** The entries of one folder of the Session, folders first, each group by name. `.git` is left out. */
export const listFolder = async (
  folder: string,
  relativeDir: string,
  gitExecutable: string | null,
  pathEnv: string,
): Promise<FolderListing> => {
  const resolved = await resolveInside(folder, relativeDir);
  if (!resolved.ok) return resolved.result;
  let dirents;
  try {
    dirents = await readdir(resolved.full, { withFileTypes: true });
  } catch {
    return { _tag: 'Missing', detail: `${relativeDir || '.'} cannot be read.` };
  }
  const named = dirents
    .filter((entry) => !isGitFolder(entry.name))
    .map((entry) => ({ name: entry.name, kind: kindOf(entry) }))
    .sort((a, b) => {
      const aDir = a.kind === 'Dir' ? 0 : 1;
      const bDir = b.kind === 'Dir' ? 0 : 1;
      return aDir - bDir || a.name.localeCompare(b.name);
    });
  const truncated = named.length > MAX_LISTED_ENTRIES;
  const shown = named.slice(0, MAX_LISTED_ENTRIES);
  const ignored = await ignoredNames(resolved.full, '', shown, gitExecutable, pathEnv);
  return {
    _tag: 'Listing',
    entries: shown.map((entry) => ({ ...entry, ignored: ignored.has(entry.name) })),
    truncated,
  };
};

/** The text of one file of the Session, unless it is binary, too large or not a regular file. */
export const readTextFile = async (folder: string, relativePath: string): Promise<TextFile> => {
  const resolved = await resolveInside(folder, relativePath);
  if (!resolved.ok) {
    return resolved.result._tag === 'Invalid'
      ? { _tag: 'Invalid', detail: resolved.result.detail }
      : { _tag: 'NoPreview', reason: 'Missing' };
  }
  let info;
  try {
    info = await stat(resolved.full);
  } catch {
    return { _tag: 'NoPreview', reason: 'Missing' };
  }
  if (!info.isFile()) return { _tag: 'NoPreview', reason: 'NotFile' };
  if (info.size > MAX_TEXT_BYTES) return { _tag: 'NoPreview', reason: 'TooLarge' };
  try {
    const handle = await open(resolved.full, 'r');
    try {
      const buffer = Buffer.alloc(info.size);
      // The file can change after stat: use what was actually read.
      const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
      const read = buffer.subarray(0, bytesRead);
      if (read.subarray(0, BINARY_PROBE_BYTES).includes(0)) {
        return { _tag: 'NoPreview', reason: 'Binary' };
      }
      return { _tag: 'Text', content: read.toString('utf8'), size: bytesRead };
    } finally {
      await handle.close();
    }
  } catch {
    return { _tag: 'NoPreview', reason: 'Unreadable' };
  }
};

const walkFiles = async (root: string): Promise<ReadonlyArray<string>> => {
  const out: string[] = [];
  const walk = async (dir: string, prefix: string): Promise<void> => {
    if (out.length >= MAX_SEARCH_WALK_FILES) return;
    let dirents;
    try {
      dirents = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of dirents) {
      if (out.length >= MAX_SEARCH_WALK_FILES) return;
      if (isGitFolder(entry.name) || entry.name === 'node_modules') continue;
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name), rel);
      } else if (entry.isFile()) {
        out.push(rel);
      }
    }
  };
  await walk(root, '');
  return out;
};

const hasGitSegment = (relPath: string): boolean => relPath.split('/').some(isGitFolder);

const depthOf = (relPath: string): number => {
  let count = 0;
  for (let i = 0; i < relPath.length; i++) {
    if (relPath[i] === '/') count++;
  }
  return count;
};

const matchScore = (relPathLower: string, q: string): number | null => {
  const slash = relPathLower.lastIndexOf('/');
  const basename = slash < 0 ? relPathLower : relPathLower.slice(slash + 1);
  if (basename.startsWith(q)) return 0;
  if (basename.includes(q)) return 1;
  if (relPathLower.startsWith(q)) return 2;
  if (relPathLower.includes(q)) return 3;
  return null;
};

/** Searches relative POSIX file paths inside the Session's folder for Composer `#` mentions. */
export const searchFiles = async (
  folder: string,
  query: string,
  gitExecutable: string | null,
  pathEnv: string,
  limit = MAX_SEARCH_RESULTS,
): Promise<FileSearchResult> => {
  let root: string;
  try {
    root = await realpath(folder);
  } catch {
    return { _tag: 'Missing', detail: 'The Session folder does not exist.' };
  }
  const effectiveLimit = Math.max(
    1,
    Math.min(MAX_SEARCH_RESULTS, Math.floor(Number.isFinite(limit) ? limit : MAX_SEARCH_RESULTS)),
  );
  let candidates: ReadonlyArray<string> | null = null;
  if (gitExecutable !== null) {
    const result = await runGit(
      gitExecutable,
      ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      root,
      pathEnv,
    );
    if (result.exitCode === 0) {
      candidates = result.stdout
        .split('\0')
        .filter((item) => item.length > 0 && !hasGitSegment(item));
    }
  }
  if (candidates === null) {
    candidates = await walkFiles(root);
  }
  const q = query.trim().toLowerCase();
  if (q === '') {
    const sorted = [...candidates].sort((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b));
    return {
      _tag: 'Matches',
      paths: sorted.slice(0, effectiveLimit),
      truncated: sorted.length > effectiveLimit,
    };
  }
  const scored: Array<{ readonly path: string; readonly score: number }> = [];
  for (const relPath of candidates) {
    const score = matchScore(relPath.toLowerCase(), q);
    if (score !== null) scored.push({ path: relPath, score });
  }
  scored.sort(
    (a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path),
  );
  return {
    _tag: 'Matches',
    paths: scored.slice(0, effectiveLimit).map((item) => item.path),
    truncated: scored.length > effectiveLimit,
  };
};
