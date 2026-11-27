import { Context, Effect, Layer, Schema } from 'effect';
import { GitHostError } from '../../src/shared/pull-requests/pull-requests.rpc';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import { SecretStorage } from '../devices/secret-storage';
import { HostAuth } from '../git-hosts/host-auth';
import { Store, type VersionedFile } from '../store/store';

const StoredAccount = Schema.Struct({ sealedToken: Schema.optionalKey(Schema.String) });
const accountFile: VersionedFile<typeof StoredAccount.Type> = {
  file: 'issue-trackers/accounts.json',
  version: 1,
  migrations: [],
  schema: StoredAccount,
  initial: () => ({}),
};
export interface TrackerAuthShape {
  readonly connectAzure: (
    token: string,
    mode: 'secure' | 'session-only',
  ) => Effect.Effect<void, IssueTrackerError>;
  readonly disconnectAzure: Effect.Effect<void>;
  readonly getAzureState: Effect.Effect<
    { readonly status: 'connected' | 'disconnected'; readonly secretStorageAvailable: boolean },
    IssueTrackerError
  >;
  readonly withToken: <A, E>(
    kind: 'github' | 'azure-devops',
    use: (token: string) => Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | IssueTrackerError>;
}
export class TrackerAuth extends Context.Service<TrackerAuth, TrackerAuthShape>()(
  'issue-trackers/TrackerAuth',
) {}
export const layerTrackerAuth = Layer.effect(
  TrackerAuth,
  Effect.gen(function* () {
    const store = yield* Store;
    const secrets = yield* SecretStorage;
    const hosts = yield* HostAuth;
    let sessionToken: string | undefined;
    const read = () =>
      store
        .readVersioned(accountFile)
        .pipe(
          Effect.mapError(
            (error) => new IssueTrackerError({ reason: 'TrackerError', detail: error.detail }),
          ),
        );
    return {
      getAzureState: Effect.gen(function* () {
        const stored = yield* read();
        const secretStorageAvailable = yield* secrets.available;
        return {
          status:
            sessionToken !== undefined || stored.sealedToken !== undefined
              ? 'connected'
              : 'disconnected',
          secretStorageAvailable,
        };
      }),
      connectAzure: Effect.fnUntraced(function* (raw, mode) {
        const token = raw.trim();
        if (!token)
          return yield* new IssueTrackerError({
            reason: 'NotAuthenticated',
            detail: 'Enter an Azure DevOps personal access token.',
          });
        if (mode === 'secure') {
          if (!(yield* secrets.available))
            return yield* new IssueTrackerError({
              reason: 'UnsupportedCapability',
              detail: 'Secure storage is unavailable. Choose session-only authentication.',
            });
          const sealedToken = yield* secrets.seal(token);
          yield* store.writeVersioned(accountFile, { sealedToken });
          sessionToken = undefined;
        } else {
          yield* store.writeVersioned(accountFile, {});
          sessionToken = token;
        }
      }),
      disconnectAzure: Effect.gen(function* () {
        sessionToken = undefined;
        yield* store.writeVersioned(accountFile, {});
        yield* store.removeDir('issue-trackers/cache/azure-devops');
      }),
      withToken: (kind, use) => {
        if (kind === 'github')
          return hosts.withToken('github', use).pipe(
            Effect.mapError((error) =>
              error instanceof GitHostError
                ? new IssueTrackerError({
                    reason:
                      error.reason === 'HostError' ||
                      error.reason === 'ValidationFailed' ||
                      error.reason === 'Conflict'
                        ? 'TrackerError'
                        : error.reason,
                    detail: error.detail,
                  })
                : error,
            ),
          );
        return Effect.gen(function* () {
          const stored = yield* read();
          const token =
            sessionToken ??
            (stored.sealedToken === undefined
              ? undefined
              : (yield* secrets.open(stored.sealedToken)).plain);
          if (token === undefined)
            return yield* new IssueTrackerError({
              reason: 'NotAuthenticated',
              detail: 'Connect an Azure DevOps account.',
            });
          return yield* use(token);
        });
      },
    } satisfies TrackerAuthShape;
  }),
);
