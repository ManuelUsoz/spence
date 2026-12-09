import type { CustomGroup, CustomGroupId } from '../../../shared/projects/projects.rpc';
import type {
  SessionStatus,
  SessionSummary,
  SessionTitle,
} from '../../../shared/sessions/sessions.rpc';
import { titleOf } from '../../core/tabs';

/** A labelled run of Sessions in the sidebar list (Needs you, Today, Earlier, Custom group, or an unlabelled Flat run). */
export interface SessionGroup<T> {
  /** Stable identifier used for tracking and collapse persistence; falls back to `label`. */
  readonly key?: string;
  /** Section header text; empty string renders rows with no section header (Flat mode). */
  readonly label: string;
  /** Optional muted marker appended to the header (e.g. `(missing)` for removed Worktrees). */
  readonly mutedSuffix?: string;
  readonly items: ReadonlyArray<T>;
  /** Present when this group is a user-created per-Project Custom group. */
  readonly customGroupId?: CustomGroupId;
}

/** Minimal Worktree metadata needed to label and order Worktree groups. */
export interface WorktreeInfo {
  readonly path: string;
  readonly folderName: string;
  readonly branch: string | null;
  readonly isPrimary: boolean;
  readonly missing: boolean;
}

const startOfDay = (time: number): number => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

/** Splits items already sorted newest first into Today and Earlier (local calendar days); empty groups are left out. */
export const groupTodayEarlier = <T>(
  items: ReadonlyArray<T>,
  at: (item: T) => number,
  now: number,
): ReadonlyArray<SessionGroup<T>> => {
  const today = startOfDay(now);
  const recent = items.filter((item) => at(item) >= today);
  const earlier = items.filter((item) => at(item) < today);
  return [
    ...(recent.length > 0 ? [{ key: 'today', label: $localize`Today`, items: recent }] : []),
    ...(earlier.length > 0 ? [{ key: 'earlier', label: $localize`Earlier`, items: earlier }] : []),
  ];
};

/** Wraps items in a single unlabelled group for Flat mode (no section header). */
export const groupFlat = <T>(items: ReadonlyArray<T>): ReadonlyArray<SessionGroup<T>> =>
  items.length > 0 ? [{ key: 'flat', label: '', items }] : [];

/**
 * Groups items into per-Project Custom groups in user-defined order (keeping empty Custom groups visible
 * as drop targets), followed by `Ungrouped` at the bottom (hidden when empty).
 */
export const groupCustom = <T>(
  items: ReadonlyArray<T>,
  groups: ReadonlyArray<CustomGroup>,
  groupIdOf: (item: T) => CustomGroupId | undefined,
): ReadonlyArray<SessionGroup<T>> => {
  const buckets = new Map<CustomGroupId, Array<T>>();
  for (const group of groups) {
    buckets.set(group.id, []);
  }
  const ungrouped: Array<T> = [];
  for (const item of items) {
    const id = groupIdOf(item);
    const bucket = id === undefined ? undefined : buckets.get(id);
    if (bucket !== undefined) {
      bucket.push(item);
    } else {
      ungrouped.push(item);
    }
  }
  const result: Array<SessionGroup<T>> = groups.map((group) => ({
    key: `custom:${group.id}`,
    label: group.name,
    items: buckets.get(group.id) ?? [],
    customGroupId: group.id,
  }));
  if (ungrouped.length > 0) {
    result.push({ key: 'ungrouped', label: $localize`Ungrouped`, items: ungrouped });
  }
  return result;
};

/** Normalizes a filesystem path for cross-platform Worktree matching. */
export const normalizeWorktreePath = (p: string): string =>
  p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();

/** Extracts the trailing folder name from a path string. */
export const folderNameOf = (p: string): string => {
  const trimmed = p.replaceAll('\\', '/').replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx === -1 ? trimmed : trimmed.slice(idx + 1);
};

/**
 * Groups Sessions by live status: Blocked -> Error -> Pinned (when non-empty) -> Working -> Idle.
 * Empty sections are omitted; input order (newest activity first) is preserved inside each section.
 */
export const groupByStatus = <T>(
  items: ReadonlyArray<T>,
  statusOf: (item: T) => SessionStatus,
  isPinned?: (item: T) => boolean,
): ReadonlyArray<SessionGroup<T>> => {
  const blocked: T[] = [];
  const error: T[] = [];
  const pinned: T[] = [];
  const working: T[] = [];
  const idle: T[] = [];

  for (const item of items) {
    const status = statusOf(item);
    if (status === 'blocked') blocked.push(item);
    else if (status === 'error') error.push(item);
    else if (isPinned?.(item) === true) pinned.push(item);
    else if (status === 'working') working.push(item);
    else idle.push(item);
  }

  return [
    ...(blocked.length > 0
      ? [{ key: 'status:blocked', label: $localize`:sidebar status group:Blocked`, items: blocked }]
      : []),
    ...(error.length > 0
      ? [{ key: 'status:error', label: $localize`:sidebar status group:Error`, items: error }]
      : []),
    ...(pinned.length > 0
      ? [{ key: 'status:pinned', label: $localize`:sidebar status group:Pinned`, items: pinned }]
      : []),
    ...(working.length > 0
      ? [{ key: 'status:working', label: $localize`:sidebar status group:Working`, items: working }]
      : []),
    ...(idle.length > 0
      ? [{ key: 'status:idle', label: $localize`:sidebar status group:Idle`, items: idle }]
      : []),
  ];
};

/**
 * Groups Sessions by Agent Catalog display name, ordered by most recent Session activity.
 * Falls back to the raw `agentId` when no Catalog entry matches.
 */
export const groupByAgent = <T>(
  items: ReadonlyArray<T>,
  agentIdOf: (item: T) => string,
  at: (item: T) => number,
  agentNames: ReadonlyMap<string, string>,
): ReadonlyArray<SessionGroup<T>> => {
  const buckets = new Map<string, { maxAt: number; items: T[] }>();
  for (const item of items) {
    const agentId = agentIdOf(item);
    const time = at(item);
    const existing = buckets.get(agentId);
    if (existing === undefined) {
      buckets.set(agentId, { maxAt: time, items: [item] });
    } else {
      existing.items.push(item);
      if (time > existing.maxAt) existing.maxAt = time;
    }
  }
  return [...buckets.entries()]
    .sort(([, a], [, b]) => b.maxAt - a.maxAt)
    .map(([agentId, bucket]) => ({
      key: `agent:${agentId}`,
      label: agentNames.get(agentId) ?? agentId,
      items: bucket.items,
    }));
};

/**
 * Groups Sessions by their Worktree's branch name (folder name on detached HEAD), primary checkout first
 * and remaining Worktrees by most recent Session activity. Non-Git Projects (`worktrees === null`) fall
 * back to Flat. Missing/removed Worktrees show their last folder name with a muted `(missing)` marker.
 */
export const groupByWorktree = <T>(
  items: ReadonlyArray<T>,
  cwdOf: (item: T) => string | undefined,
  at: (item: T) => number,
  worktrees: ReadonlyArray<WorktreeInfo> | null,
  fallbackPath?: string,
): ReadonlyArray<SessionGroup<T>> => {
  if (worktrees === null) return groupFlat(items);

  const byNormalizedPath = new Map<string, WorktreeInfo>();
  for (const entry of worktrees) {
    byNormalizedPath.set(normalizeWorktreePath(entry.path), entry);
  }

  const buckets = new Map<
    string,
    {
      readonly key: string;
      readonly label: string;
      readonly mutedSuffix?: string;
      readonly isPrimary: boolean;
      maxAt: number;
      readonly items: T[];
    }
  >();

  const missingLabel = $localize`:missing worktree marker:(missing)`;

  for (const item of items) {
    const rawCwd = cwdOf(item) ?? fallbackPath ?? '';
    const norm = normalizeWorktreePath(rawCwd);
    const entry = byNormalizedPath.get(norm);
    const time = at(item);
    const existing = buckets.get(norm);
    if (existing !== undefined) {
      existing.items.push(item);
      if (time > existing.maxAt) existing.maxAt = time;
      continue;
    }
    if (entry !== undefined) {
      const label = entry.missing ? entry.folderName : (entry.branch ?? entry.folderName);
      buckets.set(norm, {
        key: `worktree:${norm}`,
        label,
        ...(entry.missing ? { mutedSuffix: missingLabel } : {}),
        isPrimary: entry.isPrimary,
        maxAt: time,
        items: [item],
      });
    } else {
      buckets.set(norm, {
        key: `worktree:${norm}`,
        label: folderNameOf(rawCwd) || rawCwd,
        mutedSuffix: missingLabel,
        isPrimary: false,
        maxAt: time,
        items: [item],
      });
    }
  }

  return [...buckets.values()]
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return b.maxAt - a.maxAt;
    })
    .map((bucket) => ({
      key: bucket.key,
      label: bucket.label,
      ...(bucket.mutedSuffix === undefined ? {} : { mutedSuffix: bucket.mutedSuffix }),
      items: bucket.items,
    }));
};

/** How long ago, short: now, 5m, 2h, 3d, then the date. */
export const shortAge = (time: number, now: number, locale: string): string => {
  const elapsed = Math.max(0, now - time);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return $localize`:time since, under a minute:now`;
  if (minutes < 60) return $localize`:time since, in minutes:${minutes}:count:m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return $localize`:time since, in hours:${hours}:count:h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return $localize`:time since, in days:${days}:count:d`;
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(time);
};

/** What a Session is listed and tabbed by: the user's title, else the automatic one, else "New Session". */
export const sessionTitle = (title: SessionTitle): string =>
  titleOf(title) ?? $localize`New Session`;

/** The Sessions a Project lists (archived ones are not), newest activity first. */
export const listed = (sessions: ReadonlyArray<SessionSummary>): ReadonlyArray<SessionSummary> =>
  sessions
    .filter((session) => session.archivedAt === undefined)
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);

/** Sessions listed before "Show more"; the open and running ones stay visible past it. */
export const SESSION_CAP = 12;

export interface CapResult<T> {
  readonly visible: ReadonlyArray<T>;
  readonly hiddenCount: number;
}

/** Caps a Project's Sessions at `cap` while keeping pinned items visible past the cap. */
export const capSessions = <T>(
  items: ReadonlyArray<T>,
  options: {
    readonly cap: number;
    readonly expanded: boolean;
    readonly isPinned: (item: T) => boolean;
  },
): CapResult<T> => {
  const hiddenCount = items.filter(
    (item, index) => index >= options.cap && !options.isPinned(item),
  ).length;
  const visible = options.expanded
    ? items
    : items.filter((item, index) => index < options.cap || options.isPinned(item));
  return { visible, hiddenCount };
};

/** The Project's archived Sessions, newest activity first. */
export const archived = (sessions: ReadonlyArray<SessionSummary>): ReadonlyArray<SessionSummary> =>
  sessions
    .filter((session) => session.archivedAt !== undefined)
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
