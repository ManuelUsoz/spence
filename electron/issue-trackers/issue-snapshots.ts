import { Context, Effect, Layer } from 'effect';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import type { IssueKey } from '../../src/shared/issue-trackers/issue-key';
import type { ProjectId } from '../../src/shared/projects/projects.rpc';
import type { IssuePart } from '../../src/shared/sessions/sessions.rpc';
import { Projects } from '../projects/projects';
import { Store } from '../store/store';
import {
  bindingCacheDirectory,
  readCachedDetail,
  readCachedDetailFetchedAt,
  saveCachedDetail,
} from './binding-cache';
import { TrackerAuth } from './tracker-auth';
import { runIssueWorker } from './worker-client';

export interface IssueRef {
  readonly projectId: ProjectId;
  readonly key: IssueKey;
}

export class IssueSnapshots extends Context.Service<
  IssueSnapshots,
  {
    readonly snapshot: (
      ref: IssueRef,
      pinnedRefs: ReadonlyArray<IssueRef>,
    ) => Effect.Effect<IssuePart, IssueTrackerError>;
  }
>()('issue-trackers/IssueSnapshots') {}

export const layerIssueSnapshots = Layer.effect(
  IssueSnapshots,
  Effect.gen(function* () {
    const projects = yield* Projects;
    const store = yield* Store;
    const auth = yield* TrackerAuth;
    return {
      snapshot: Effect.fnUntraced(function* (ref: IssueRef, pinnedRefs: ReadonlyArray<IssueRef>) {
        const project = yield* projects
          .check(ref.projectId)
          .pipe(
            Effect.mapError(
              (error) => new IssueTrackerError({ reason: 'NotFound', detail: error.detail }),
            ),
          );
        const binding = project.settings.issueTracker;
        if (binding === undefined)
          return yield* new IssueTrackerError({
            reason: 'TrackerUnavailable',
            detail: 'Configure an issue tracker for this Project.',
          });
        const refresh = Effect.gen(function* () {
          const scopes = yield* runIssueWorker(auth, {
            kind: 'discoverScopes',
            tracker: binding.kind,
            path: binding.canonicalPath,
          }).pipe(
            Effect.mapError((error) =>
              error.reason === 'NotFound'
                ? new IssueTrackerError({
                    reason: 'UnsupportedCapability',
                    detail: 'Tracker scope is no longer available.',
                  })
                : error,
            ),
          );
          if (
            !Array.isArray(scopes) ||
            !scopes.some(
              (scope) =>
                typeof scope === 'object' &&
                scope !== null &&
                'opaque' in scope &&
                scope.opaque === binding.scope.opaque,
            )
          ) {
            return yield* new IssueTrackerError({
              reason: 'UnsupportedCapability',
              detail: 'Tracker scope is no longer available.',
            });
          }
          return yield* runIssueWorker(auth, {
            kind: 'getIssue',
            tracker: binding.kind,
            path: binding.canonicalPath,
            key: ref.key,
          });
        });
        const result = yield* refresh.pipe(
          Effect.map((value) => ({ value, cached: false, fetchedAt: undefined })),
          Effect.catch((error) => {
            if (
              !['NetworkUnavailable', 'RateLimited', 'TokenExpired', 'NotAuthenticated'].includes(
                error.reason,
              ) &&
              !(
                error.reason === 'UnsupportedCapability' &&
                error.detail === 'Tracker scope is no longer available.'
              )
            )
              return Effect.fail(error);
            return Effect.gen(function* () {
              const value = yield* readCachedDetail(store, binding, ref.key);
              if (value === null) return yield* error;
              const fetchedAt = yield* readCachedDetailFetchedAt(store, binding, ref.key);
              return { value, cached: true, fetchedAt };
            });
          }),
          Effect.mapError((error) =>
            error instanceof IssueTrackerError
              ? error
              : new IssueTrackerError({
                  reason: 'TrackerError',
                  detail: 'Could not read the Issue cache.',
                }),
          ),
        );
        const detail = result.value;
        if (
          detail === null ||
          detail === undefined ||
          typeof detail !== 'object' ||
          Array.isArray(detail) ||
          !('linked' in detail)
        )
          return yield* new IssueTrackerError({
            reason: 'TrackerError',
            detail: 'Invalid Issue detail.',
          });
        const allProjects = yield* projects.list;
        const sharedProjects = new Set(
          allProjects
            .filter(
              (candidate) =>
                candidate.settings.issueTracker !== undefined &&
                bindingCacheDirectory(candidate.settings.issueTracker) ===
                  bindingCacheDirectory(binding),
            )
            .map((candidate) => candidate.id),
        );
        const pinned = new Set(
          pinnedRefs
            .filter((pinnedRef) => sharedProjects.has(pinnedRef.projectId))
            .map((pinnedRef) => pinnedRef.key),
        );
        pinned.add(ref.key);
        if (!result.cached)
          yield* saveCachedDetail(store, binding, detail, pinned).pipe(
            Effect.mapError(
              () =>
                new IssueTrackerError({
                  reason: 'TrackerError',
                  detail: 'Could not save the Issue cache.',
                }),
            ),
          );
        const formatted = yield* runIssueWorker(auth, { kind: 'formatIssueSnapshot', detail });
        if (
          formatted === null ||
          formatted === undefined ||
          typeof formatted !== 'object' ||
          Array.isArray(formatted) ||
          !('omittedComments' in formatted)
        )
          return yield* new IssueTrackerError({
            reason: 'TrackerError',
            detail: 'Invalid Issue snapshot.',
          });
        return {
          _tag: 'issue',
          ref,
          binding,
          ...formatted,
          ...(result.cached
            ? { cachedFetchedAt: new Date(result.fetchedAt ?? 0).toISOString() }
            : {}),
        };
      }),
    };
  }),
);
