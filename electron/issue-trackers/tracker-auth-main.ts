import { Layer } from 'effect';
import { layerMergedPathMain } from '../agents/e2e-agent';
import { layerPathSources } from '../agents/merged-path';
import { layerSecretStorageLive } from '../devices/secret-storage-electron';
import { layerGitHubHttpLive } from '../git-hosts/github-http';
import { layerGhCliLive, layerHostAuth } from '../git-hosts/host-auth';
import { layerStoreUserData } from '../store/store';
import { layerTrackerAuth } from './tracker-auth';

export const layerHostAuthMain = layerHostAuth.pipe(
  Layer.provide(layerStoreUserData),
  Layer.provide(layerSecretStorageLive),
  Layer.provide(layerGitHubHttpLive),
  Layer.provide(
    layerGhCliLive.pipe(Layer.provide(layerMergedPathMain), Layer.provide(layerPathSources)),
  ),
);
export const layerTrackerAuthMain = layerTrackerAuth.pipe(
  Layer.provide(Layer.mergeAll(layerStoreUserData, layerSecretStorageLive, layerHostAuthMain)),
);
