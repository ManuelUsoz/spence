import { Layer } from 'effect';
import { IssueTrackersRpcs } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { layerSecretStorageLive } from '../devices/secret-storage-electron';
import { layerTrackerAuth, TrackerAuth } from '../issue-trackers/tracker-auth';
import { runIssueWorker } from '../issue-trackers/worker-client';
import { layerStoreUserData } from '../store/store';
import { layerHostAuthMain } from './pull-requests';

export const layerTrackerAuthMain = layerTrackerAuth.pipe(
  Layer.provide(Layer.mergeAll(layerStoreUserData, layerSecretStorageLive, layerHostAuthMain)),
);
export const layerIssueTrackersHandlers = IssueTrackersRpcs.toLayer({
  'IssueTrackers.getAccount': () => TrackerAuth.use((auth) => auth.getAzureState),
  'IssueTrackers.connectAzure': ({ token, persistMode }) =>
    TrackerAuth.use((auth) => auth.connectAzure(token, persistMode)),
  'IssueTrackers.verifyAzure': () =>
    TrackerAuth.use((auth) => runIssueWorker(auth, { kind: 'verifyAzure' })),
  'IssueTrackers.disconnectAzure': () => TrackerAuth.use((auth) => auth.disconnectAzure),
}).pipe(Layer.provide(layerTrackerAuthMain));
