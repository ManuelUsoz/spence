import { describe, expect, it } from 'vitest';
import { CustomGroupId } from '../../../shared/projects/projects.rpc';
import type { SessionStatus } from '../../../shared/sessions/sessions.rpc';
import {
  capSessions,
  groupByAgent,
  groupByStatus,
  groupByWorktree,
  groupCustom,
  groupFlat,
  groupTodayEarlier,
  type WorktreeInfo,
} from './session-groups';

const at = (month: number, day: number, hour: number): number =>
  new Date(2026, month, day, hour, 0).getTime();
const NOW = at(10, 12, 15);

describe('groupTodayEarlier', () => {
  it('splits newest-first items at local midnight into Today and Earlier', () => {
    const items = [at(10, 12, 14), at(10, 12, 0), at(10, 11, 23), at(7, 3, 9)];
    const groups = groupTodayEarlier(items, (time) => time, NOW);
    expect(groups.map((group) => [group.label, group.items.length])).toEqual([
      ['Today', 2],
      ['Earlier', 2],
    ]);
  });

  it('leaves out a group with nothing in it', () => {
    expect(
      groupTodayEarlier([at(10, 1, 9)], (time) => time, NOW).map((group) => group.label),
    ).toEqual(['Earlier']);
    expect(groupTodayEarlier([], (time) => time, NOW)).toEqual([]);
  });
});

describe('capSessions', () => {
  const items = [1, 2, 3, 4, 5, 6];

  it('hides what is past the cap, but keeps pinned items visible', () => {
    const result = capSessions(items, { cap: 3, expanded: false, isPinned: (n) => n === 5 });
    expect(result.visible).toEqual([1, 2, 3, 5]);
    expect(result.hiddenCount).toBe(2);
  });

  it('shows everything once expanded', () => {
    const result = capSessions(items, { cap: 3, expanded: true, isPinned: () => false });
    expect(result.visible).toEqual(items);
  });
});

describe('groupFlat', () => {
  it('wraps non-empty items in a single unlabelled group and returns empty for empty input', () => {
    expect(groupFlat([1, 2, 3])).toEqual([{ key: 'flat', label: '', items: [1, 2, 3] }]);
    expect(groupFlat([])).toEqual([]);
  });
});

describe('groupCustom', () => {
  const g1 = CustomGroupId.make('g1');
  const g2 = CustomGroupId.make('g2');
  const groups = [
    { id: g1, name: 'Frontend' },
    { id: g2, name: 'Backend' },
  ];

  it('preserves user-defined group order, keeps empty Custom groups visible, and puts Ungrouped at the bottom', () => {
    const items = [
      { id: 'a', group: g2 },
      { id: 'b', group: undefined },
      { id: 'c', group: g2 },
    ];
    const result = groupCustom(items, groups, (item) => item.group);
    expect(result.map((g) => [g.key, g.label, g.customGroupId, g.items.map((i) => i.id)])).toEqual([
      ['custom:g1', 'Frontend', g1, []],
      ['custom:g2', 'Backend', g2, ['a', 'c']],
      ['ungrouped', 'Ungrouped', undefined, ['b']],
    ]);
  });

  it('hides Ungrouped when every item belongs to a Custom group', () => {
    const items = [{ id: 'a', group: g1 }];
    const result = groupCustom(items, groups, (item) => item.group);
    expect(result.map((g) => g.label)).toEqual(['Frontend', 'Backend']);
  });
});

describe('groupByStatus', () => {
  interface Item {
    readonly id: string;
    readonly status: SessionStatus;
    readonly pinned?: boolean;
  }

  it('orders Blocked -> Error -> Pinned -> Working -> Idle and hides empty sections', () => {
    const items: ReadonlyArray<Item> = [
      { id: 'i1', status: 'idle' },
      { id: 'w1', status: 'working' },
      { id: 'p1', status: 'idle', pinned: true },
      { id: 'p2', status: 'working', pinned: true },
      { id: 'e1', status: 'error', pinned: true },
      { id: 'b1', status: 'blocked', pinned: true },
    ];
    const groups = groupByStatus(
      items,
      (item) => item.status,
      (item) => item.pinned === true,
    );
    expect(groups.map((g) => [g.key, g.label, g.items.map((i) => i.id)])).toEqual([
      ['status:blocked', 'Blocked', ['b1']],
      ['status:error', 'Error', ['e1']],
      ['status:pinned', 'Pinned', ['p1', 'p2']],
      ['status:working', 'Working', ['w1']],
      ['status:idle', 'Idle', ['i1']],
    ]);
  });

  it('omits empty sections including Pinned when nothing is pinned', () => {
    const items: ReadonlyArray<Item> = [
      { id: 'w1', status: 'working' },
      { id: 'i1', status: 'idle' },
    ];
    const groups = groupByStatus(items, (item) => item.status);
    expect(groups.map((g) => g.label)).toEqual(['Working', 'Idle']);
  });
});

describe('groupByAgent', () => {
  it('groups by Catalog display name and orders groups by most recent activity', () => {
    const items = [
      { id: 's1', agentId: 'codex', at: 300 },
      { id: 's2', agentId: 'claude', at: 200 },
      { id: 's3', agentId: 'codex', at: 100 },
      { id: 's4', agentId: 'unknown-agent', at: 250 },
    ];
    const names = new Map([
      ['claude', 'Claude Code'],
      ['codex', 'Codex'],
    ]);
    const groups = groupByAgent(
      items,
      (i) => i.agentId,
      (i) => i.at,
      names,
    );
    expect(groups.map((g) => [g.key, g.label, g.items.map((i) => i.id)])).toEqual([
      ['agent:codex', 'Codex', ['s1', 's3']],
      ['agent:unknown-agent', 'unknown-agent', ['s4']],
      ['agent:claude', 'Claude Code', ['s2']],
    ]);
  });
});

describe('groupByWorktree', () => {
  const worktrees: ReadonlyArray<WorktreeInfo> = [
    { path: '/repo', folderName: 'repo', branch: 'main', isPrimary: true, missing: false },
    {
      path: '/repo-feat',
      folderName: 'repo-feat',
      branch: 'feat/auth',
      isPrimary: false,
      missing: false,
    },
    {
      path: '/repo-detached',
      folderName: 'repo-detached',
      branch: null,
      isPrimary: false,
      missing: false,
    },
    {
      path: '/repo-gone',
      folderName: 'repo-gone',
      branch: 'old-branch',
      isPrimary: false,
      missing: true,
    },
  ];

  it('places primary checkout first, orders others by activity, uses folder name on detached HEAD, and marks missing', () => {
    const items = [
      { id: 's-det', cwd: '/repo-detached', at: 500 },
      { id: 's-unreg', cwd: '/work/removed-wt', at: 400 },
      { id: 's-feat', cwd: '/repo-feat', at: 300 },
      { id: 's-gone', cwd: '/repo-gone', at: 200 },
      { id: 's-main', cwd: '/repo', at: 100 },
    ];
    const groups = groupByWorktree(
      items,
      (i) => i.cwd,
      (i) => i.at,
      worktrees,
    );
    expect(
      groups.map((g) => [g.label, g.mutedSuffix ?? null, g.items.map((i) => i.id)]),
    ).toEqual([
      ['main', null, ['s-main']],
      ['repo-detached', null, ['s-det']],
      ['removed-wt', '(missing)', ['s-unreg']],
      ['feat/auth', null, ['s-feat']],
      ['repo-gone', '(missing)', ['s-gone']],
    ]);
  });

  it('falls back to flat list for non-Git projects', () => {
    const items = [{ id: 's1', cwd: '/plain', at: 100 }];
    const groups = groupByWorktree(
      items,
      (i) => i.cwd,
      (i) => i.at,
      null,
    );
    expect(groups).toEqual([{ key: 'flat', label: '', items }]);
  });
});
