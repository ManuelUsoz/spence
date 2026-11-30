import { copyFile, lstat, mkdir, mkdtemp, realpath, rename, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { Effect } from 'effect';
import { ProjectsError } from '../../src/shared/projects/projects.rpc';
import { folderKey } from './folder-key';

const invalidFile = (detail: string) =>
  new ProjectsError({ reason: 'InvalidWorktreeFile', detail });

const filesystem = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (error) => invalidFile(error instanceof Error ? error.message : String(error)),
  });

const components = (file: string) => {
  const windows = process.platform === 'win32';
  const parts = file.split(windows ? /[\\/]/ : '/');
  const invalid = parts.some(
    (part) =>
      part === '' ||
      part === '.' ||
      part === '..' ||
      part.toLowerCase() === '.git' ||
      (windows && (/[:<>|"*?]/.test(part) || part.endsWith('.') || part.endsWith(' '))),
  );
  return invalid
    ? Effect.fail(invalidFile(`"${file}" must be a Project-relative file path.`))
    : Effect.succeed(parts);
};

const infoAt = (file: string) =>
  filesystem(() =>
    lstat(file).catch((error: NodeJS.ErrnoException) =>
      error.code === 'ENOENT' ? undefined : Promise.reject(error),
    ),
  );

/** Walk from the real checkout root and reject links and aliases along the path. */
const fileAt = Effect.fnUntraced(function* (root: string, file: string, createParents: boolean) {
  const parts = yield* components(file);
  const outside = () => invalidFile(`"${file}" must refer to a regular file inside the checkout.`);
  let current = yield* filesystem(() => realpath(root));
  if (folderKey(current, process.platform) !== folderKey(path.resolve(root), process.platform)) {
    return yield* outside();
  }
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const last = index === parts.length - 1;
    const info = yield* infoAt(current);
    if (info === undefined && createParents) {
      if (!last) yield* filesystem(() => mkdir(current));
      continue;
    }
    if (info === undefined || (last ? !info.isFile() : !info.isDirectory())) {
      return yield* outside();
    }
    const resolved = yield* filesystem(() => realpath(current));
    if (folderKey(resolved, process.platform) !== folderKey(current, process.platform)) {
      return yield* outside();
    }
  }
  return current;
});

export const validateProjectFiles = Effect.fnUntraced(function* (
  root: string,
  files: ReadonlyArray<string>,
) {
  const parts = yield* Effect.forEach(files, components);
  const paths = [...new Set(parts.map((file) => file.join('/')))];
  for (const file of paths) yield* fileAt(root, file, false);
  return paths;
});

export const copyProjectFiles = Effect.fnUntraced(function* (
  source: string,
  destination: string,
  files: ReadonlyArray<string>,
) {
  for (const file of files) {
    const from = yield* fileAt(source, file, false);
    const to = yield* fileAt(destination, file, true);
    // Replace the destination entry so an existing hard link cannot redirect writes.
    yield* filesystem(async () => {
      const temporary = await mkdtemp(path.join(path.dirname(to), '.spence-copy-'));
      try {
        const staged = path.join(temporary, 'file');
        await copyFile(from, staged);
        await rename(staged, to);
      } finally {
        await rm(path.join(temporary, 'file'), { force: true });
        await rmdir(temporary);
      }
    });
  }
});
