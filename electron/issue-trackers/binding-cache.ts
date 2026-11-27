import { createHash } from 'node:crypto';
import type { TrackerBinding } from '../../src/shared/projects/projects.rpc';

/** Cache identity excludes the display label, which may change without changing the scope. */
export const bindingCacheDirectory = (binding: TrackerBinding): string => {
  const key = JSON.stringify([binding.kind, binding.canonicalPath, binding.scope.opaque]);
  return `issue-trackers/cache/${binding.kind}/${createHash('sha256').update(key).digest('hex')}`;
};
