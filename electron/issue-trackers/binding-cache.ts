import { createHash } from 'node:crypto';
import type { TrackerBinding } from '../../src/shared/projects/projects.rpc';

/** Cache identity excludes the display label, which may change without changing the scope. */
export const bindingCacheDirectory = (binding: TrackerBinding): string => {
  const key = JSON.stringify([binding.kind, binding.canonicalPath, binding.scope.opaque]);
  return `issue-trackers/cache/${binding.kind}/${createHash('sha256').update(key).digest('hex')}`;
};

import { Clock, Effect, Schema, Semaphore } from 'effect';
import { IssueDetail, IssueSummary } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { IssueKey } from '../../src/shared/issue-trackers/issue-key';
import type { StoreShape, VersionedFile } from '../store/store';

const lock = Semaphore.makeUnsafe(1);
const summariesFile = (
  binding: TrackerBinding,
): VersionedFile<{
  readonly entries: ReadonlyArray<IssueSummary>;
  readonly syncedAt?: number;
  readonly lists?: Readonly<Record<string, ReadonlyArray<IssueKey>>>;
}> => ({
  file: `${bindingCacheDirectory(binding)}/summaries.json`,
  version: 1,
  migrations: [],
  schema: Schema.Struct({
    entries: Schema.Array(IssueSummary),
    syncedAt: Schema.optionalKey(Schema.Number),
    lists: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(IssueKey))),
  }),
  initial: () => ({ entries: [] }),
});
const detailsFile = (
  binding: TrackerBinding,
): VersionedFile<{
  readonly entries: ReadonlyArray<IssueDetail>;
  readonly fetchedAt?: Readonly<Record<string, number>>;
}> => ({
  file: `${bindingCacheDirectory(binding)}/details-lru.json`,
  version: 1,
  migrations: [],
  schema: Schema.Struct({
    entries: Schema.Array(IssueDetail),
    fetchedAt: Schema.optionalKey(Schema.Record(Schema.String, Schema.Number)),
  }),
  initial: () => ({ entries: [] }),
});
export const readCachedSummaries = (
  store: StoreShape,
  binding: TrackerBinding,
  filterKey?: string,
) =>
  store.readVersioned(summariesFile(binding)).pipe(
    Effect.map((data) => {
      const keys = filterKey === undefined ? undefined : data.lists?.[filterKey];
      if (keys === undefined) return data.entries;
      const byKey = new Map(data.entries.map((entry) => [entry.key, entry]));
      return keys.flatMap((key) => {
        const entry = byKey.get(key);
        return entry === undefined ? [] : [entry];
      });
    }),
    Effect.catchTag('StoreError', () => Effect.succeed([])),
  );
export const readCachedAt = (store: StoreShape, binding: TrackerBinding) =>
  store.readVersioned(summariesFile(binding)).pipe(
    Effect.map((data) => data.syncedAt),
    Effect.catchTag('StoreError', () => Effect.succeed(undefined)),
  );
export const reconcileCachedSummaries = (
  store: StoreShape,
  binding: TrackerBinding,
  keys: ReadonlyArray<string>,
) =>
  lock.withPermits(1)(
    Effect.gen(function* () {
      const file = summariesFile(binding);
      const data = yield* store
        .readVersioned(file)
        .pipe(Effect.catchTag('StoreError', () => Effect.succeed(file.initial())));
      const valid = new Set(keys);
      const lists = Object.fromEntries(
        Object.entries(data.lists ?? {}).map(([filter, ids]) => [
          filter,
          ids.filter((id) => valid.has(id)),
        ]),
      );
      yield* store.writeVersioned(file, {
        ...data,
        entries: data.entries.filter((entry) => valid.has(entry.key)),
        lists,
      });
    }),
  );
export const saveCachedSummaries = (
  store: StoreShape,
  binding: TrackerBinding,
  entries: ReadonlyArray<IssueSummary>,
  filterKey: string,
  append: boolean,
) =>
  lock.withPermits(1)(
    Effect.gen(function* () {
      const file = summariesFile(binding);
      const current = yield* store
        .readVersioned(file)
        .pipe(Effect.catchTag('StoreError', () => Effect.succeed(file.initial())));
      const combined = [
        ...entries,
        ...current.entries.filter((old) => !entries.some((entry) => entry.key === old.key)),
      ]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 200);
      const retained = new Set(combined.map((entry) => entry.key));
      const previous = current.lists?.[filterKey] ?? [];
      const included = new Set([...(append ? previous : []), ...entries.map((entry) => entry.key)]);
      const keys = combined
        .filter((entry) => retained.has(entry.key) && included.has(entry.key))
        .map((entry) => entry.key);
      yield* store.writeVersioned(file, {
        entries: combined,
        lists: { ...current.lists, [filterKey]: keys },
        syncedAt: yield* Clock.currentTimeMillis,
      });
    }),
  );
export const readCachedDetail = (store: StoreShape, binding: TrackerBinding, key: IssueKey) =>
  lock.withPermits(1)(
    Effect.gen(function* () {
      const file = detailsFile(binding);
      const data = yield* store
        .readVersioned(file)
        .pipe(Effect.catchTag('StoreError', () => Effect.succeed(file.initial())));
      const detail = data.entries.find((entry) => entry.key === key);
      if (detail === undefined) return null;
      yield* store.writeVersioned(file, {
        ...data,
        entries: [...data.entries.filter((entry) => entry.key !== key), detail],
      });
      return detail;
    }),
  );
export const saveCachedDetail = (
  store: StoreShape,
  binding: TrackerBinding,
  detail: IssueDetail,
  pinnedKeys: ReadonlySet<IssueKey>,
) =>
  lock.withPermits(1)(
    Effect.gen(function* () {
      const file = detailsFile(binding);
      const data = yield* store
        .readVersioned(file)
        .pipe(Effect.catchTag('StoreError', () => Effect.succeed(file.initial())));
      const ordered = [...data.entries.filter((entry) => entry.key !== detail.key), detail];
      const pinned = ordered.filter((entry) => pinnedKeys.has(entry.key));
      const unpinned = ordered.filter((entry) => !pinnedKeys.has(entry.key));
      const capacity = Math.max(0, 30 - pinned.length);
      const keep = new Set(
        [...pinned.slice(-30), ...(capacity === 0 ? [] : unpinned.slice(-capacity))].map(
          (entry) => entry.key,
        ),
      );
      yield* store.writeVersioned(file, {
        entries: ordered.filter((entry) => keep.has(entry.key)),
        fetchedAt: {
          ...Object.fromEntries(
            Object.entries(data.fetchedAt ?? {}).filter(([key]) =>
              ordered.some((entry) => entry.key === key && keep.has(entry.key)),
            ),
          ),
          [detail.key]: yield* Clock.currentTimeMillis,
        },
      });
    }),
  );

export const readCachedDetailFetchedAt = (
  store: StoreShape,
  binding: TrackerBinding,
  key: IssueKey,
) =>
  store.readVersioned(detailsFile(binding)).pipe(
    Effect.map((data) => data.fetchedAt?.[key]),
    Effect.catchTag('StoreError', () => Effect.succeed(undefined)),
  );
