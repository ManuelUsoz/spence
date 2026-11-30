import { copyFile, lstat, mkdir, mkdtemp, realpath, rename, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { folderKey } from './folder-key';

const components = (file: string): ReadonlyArray<string> => {
  const windows = process.platform === 'win32';
  const parts = file.split(windows ? /[\\/]/ : '/');
  if (
    parts.some(
      (part) =>
        part === '' ||
        part === '.' ||
        part === '..' ||
        part.toLowerCase() === '.git' ||
        (windows && (/[:<>|"*?]/.test(part) || part.endsWith('.') || part.endsWith(' '))),
    )
  ) {
    throw new Error(`"${file}" must be a Project-relative file path.`);
  }
  return parts;
};

const infoAt = (file: string) =>
  lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });

/** Walk from the real checkout root and reject links and aliases along the path. */
const fileAt = async (root: string, file: string, createParents: boolean): Promise<string> => {
  const parts = components(file);
  let current = await realpath(root);
  if (folderKey(current, process.platform) !== folderKey(path.resolve(root), process.platform)) {
    throw new Error(`"${file}" must refer to a regular file inside the checkout.`);
  }
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const last = index === parts.length - 1;
    const info = await infoAt(current);
    if (info === undefined && createParents) {
      if (!last) await mkdir(current);
      continue;
    }
    if (info === undefined || (last ? !info.isFile() : !info.isDirectory())) {
      throw new Error(`"${file}" must refer to a regular file inside the checkout.`);
    }
    if (
      folderKey(await realpath(current), process.platform) !== folderKey(current, process.platform)
    ) {
      throw new Error(`"${file}" must refer to a regular file inside the checkout.`);
    }
  }
  return current;
};

export const validateProjectFiles = async (
  root: string,
  files: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> => {
  const paths = [...new Set(files.map((file) => components(file).join('/')))];
  for (const file of paths) await fileAt(root, file, false);
  return paths;
};

export const copyProjectFiles = async (
  source: string,
  destination: string,
  files: ReadonlyArray<string>,
): Promise<void> => {
  for (const file of files) {
    const from = await fileAt(source, file, false);
    const to = await fileAt(destination, file, true);
    // Replace the destination entry so an existing hard link cannot redirect writes.
    const temporary = await mkdtemp(path.join(path.dirname(to), '.spence-copy-'));
    try {
      const staged = path.join(temporary, 'file');
      await copyFile(from, staged);
      await rename(staged, to);
    } finally {
      await rm(path.join(temporary, 'file'), { force: true });
      await rmdir(temporary);
    }
  }
};
