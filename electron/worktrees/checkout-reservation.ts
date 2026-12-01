import { realpathSync } from 'node:fs';
import path from 'node:path';
import { folderKey } from '../projects/folder-key';

export const containsCheckoutFolder = (checkout: string, folder: string): boolean => {
  const relative = path.relative(checkout, folder);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

const checkoutKey = (folder: string): string => {
  let canonical: string;
  try {
    canonical = realpathSync.native(folder);
  } catch {
    canonical = path.resolve(folder);
  }
  return folderKey(canonical, process.platform);
};

const removals = new Set<string>();
const preparation = new Map<string, number>();

const intersects = (entries: Iterable<string>, key: string): boolean => {
  for (const entry of entries) {
    if (containsCheckoutFolder(entry, key) || containsCheckoutFolder(key, entry)) return true;
  }
  return false;
};

export const checkoutRemoving = (folder: string): boolean =>
  removals.size > 0 && intersects(removals, checkoutKey(folder));

export const reserveRemoval = (folder: string): (() => void) | undefined => {
  const key = checkoutKey(folder);
  if (intersects(removals, key) || intersects(preparation.keys(), key)) return undefined;
  removals.add(key);
  return () => {
    removals.delete(key);
  };
};

export const reservePreparation = (folder: string): (() => void) | undefined => {
  const key = checkoutKey(folder);
  if (intersects(removals, key)) return undefined;
  preparation.set(key, (preparation.get(key) ?? 0) + 1);
  return () => {
    const active = preparation.get(key) ?? 1;
    if (active <= 1) preparation.delete(key);
    else preparation.set(key, active - 1);
  };
};
