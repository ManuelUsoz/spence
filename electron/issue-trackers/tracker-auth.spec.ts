import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GitHostError } from '../../src/shared/pull-requests/pull-requests.rpc';
import { layerSecretStorageFake } from '../devices/secret-storage';
import { HostAuth } from '../git-hosts/host-auth';
import { layerStore } from '../store/store';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import { TrackerAuth, layerTrackerAuth } from './tracker-auth';

const withDir = <A, E, R>(use: (dir: string) => Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => mkdtempSync(path.join(tmpdir(), 'spence-tracker-auth-'))),
    use,
    (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
  );

const makeLayer = (dir: string, available: boolean) =>
  layerTrackerAuth.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerStore(dir),
        layerSecretStorageFake({ available }),
        Layer.succeed(HostAuth, {
          withToken: (_host, use) => use('github-token'),
        } as HostAuth['Service']),
      ),
    ),
  );

describe('TrackerAuth', () => {
  it.effect('evicts Azure binding caches on disconnect', () =>
    withDir((dir) =>
      Effect.gen(function* () {
        const cache = path.join(dir, 'issue-trackers', 'cache', 'azure-boards', 'binding');
        mkdirSync(cache, { recursive: true });
        writeFileSync(path.join(cache, 'summaries.json'), '{}');
        yield* TrackerAuth.use((auth) => auth.disconnectAzure);
        expect(existsSync(cache)).toBe(false);
      }).pipe(Effect.provide(makeLayer(dir, true))),
    ),
  );
  it.effect('refuses insecure persistence but supports a session-only PAT', () =>
    withDir((dir) =>
      Effect.gen(function* () {
        const auth = yield* TrackerAuth;
        expect((yield* Effect.flip(auth.connectAzure('secret', 'secure'))).reason).toBe(
          'UnsupportedCapability',
        );
        yield* auth.connectAzure('secret', 'session-only');
        expect(yield* auth.withToken('azure-devops', Effect.succeed)).toBe('secret');
        expect(
          readFileSync(path.join(dir, 'issue-trackers', 'accounts.json'), 'utf8'),
        ).not.toContain('secret');
      }).pipe(Effect.provide(makeLayer(dir, false))),
    ),
  );

  it.effect('delegates GitHub tokens and preserves Issues-only forbidden errors', () =>
    withDir((dir) =>
      Effect.gen(function* () {
        const auth = yield* TrackerAuth;
        expect(yield* auth.withToken('github', Effect.succeed)).toBe('github-token');
        const failure = new IssueTrackerError({
          reason: 'Forbidden',
          detail: 'Grant Issues: read.',
        });
        expect(yield* Effect.flip(auth.withToken('github', () => Effect.fail(failure)))).toEqual(
          failure,
        );
      }).pipe(Effect.provide(makeLayer(dir, true))),
    ),
  );
  it.effect('preserves an expired GitHub credential as an Issue tracker error', () =>
    withDir((dir) =>
      Effect.gen(function* () {
        const auth = yield* TrackerAuth;
        const error = yield* Effect.flip(
          auth.withToken('github', () =>
            Effect.fail(new GitHostError({ reason: 'TokenExpired', detail: 'Expired' })),
          ),
        );
        expect(error).toMatchObject({ _tag: 'IssueTrackerError', reason: 'TokenExpired' });
      }).pipe(Effect.provide(makeLayer(dir, true))),
    ),
  );
  it.effect('reports account availability without returning credentials', () =>
    withDir((dir) =>
      Effect.gen(function* () {
        const auth = yield* TrackerAuth;
        expect(yield* auth.getAzureState).toEqual({
          status: 'disconnected',
          secretStorageAvailable: true,
        });
        yield* auth.connectAzure('sensitive-token', 'secure');
        expect(yield* auth.getAzureState).toEqual({
          status: 'connected',
          secretStorageAvailable: true,
        });
        yield* auth.disconnectAzure;
        expect(yield* auth.getAzureState).toEqual({
          status: 'disconnected',
          secretStorageAvailable: true,
        });
      }).pipe(Effect.provide(makeLayer(dir, true))),
    ),
  );
  it.effect('seals Azure credentials, retrieves them, and removes them on disconnect', () =>
    withDir((dir) =>
      Effect.gen(function* () {
        const auth = yield* TrackerAuth;
        yield* auth.connectAzure('secret-pat', 'secure');
        expect(
          readFileSync(path.join(dir, 'issue-trackers', 'accounts.json'), 'utf8'),
        ).not.toContain('secret-pat');
        expect(yield* auth.withToken('azure-devops', (token) => Effect.succeed(token))).toBe(
          'secret-pat',
        );
        yield* auth.disconnectAzure;
        expect((yield* Effect.flip(auth.withToken('azure-devops', Effect.succeed))).reason).toBe(
          'NotAuthenticated',
        );
      }).pipe(Effect.provide(makeLayer(dir, true))),
    ),
  );
});
