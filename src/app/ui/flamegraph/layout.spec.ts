import { describe, expect, it } from 'vitest';
import {
  computeFlamegraphLayout,
  formatFlamegraphDuration,
  formatFlamegraphTokens,
  type FlamegraphNode,
} from './layout';

const sampleTree: FlamegraphNode = {
  id: 'session',
  label: 'Session',
  category: 'session',
  startMs: 0,
  endMs: 100_000,
  tokens: 20_000,
  status: 'done',
  children: [
    {
      id: 'turn-1',
      label: 'Turn 1 · Add selector',
      category: 'turn',
      startMs: 0,
      endMs: 40_000,
      tokens: 8_000,
      status: 'done',
      children: [
        {
          id: 'model-1',
          label: 'Plan',
          category: 'model',
          startMs: 0,
          endMs: 10_000,
          tokens: 3_000,
          status: 'done',
          children: [],
        },
        {
          id: 'sub-1',
          label: 'Explore',
          category: 'subagent',
          startMs: 10_000,
          endMs: 40_000,
          tokens: 5_000,
          status: 'done',
          children: [],
        },
      ],
    },
    {
      id: 'turn-2',
      label: 'Turn 2 · Run tests',
      category: 'turn',
      startMs: 40_000,
      endMs: 100_000,
      tokens: 12_000,
      status: 'done',
      children: [
        {
          id: 'tool-1',
          label: 'Bash · npm test',
          category: 'tool',
          startMs: 40_000,
          endMs: 80_000,
          tokens: 0,
          status: 'done',
          children: [],
        },
        {
          id: 'wait-1',
          label: 'Permission: write',
          category: 'waiting',
          startMs: 80_000,
          endMs: 100_000,
          tokens: 0,
          status: 'waiting',
          children: [],
        },
      ],
    },
  ],
};

describe('flamegraph layout', () => {
  it('formats durations and tokens concisely', () => {
    expect(formatFlamegraphDuration(0)).toBe('0s');
    expect(formatFlamegraphDuration(41_000)).toBe('41s');
    expect(formatFlamegraphDuration(88_000)).toBe('1:28');
    expect(formatFlamegraphDuration(292_000)).toBe('4:52');
    expect(formatFlamegraphTokens(850)).toBe('850');
    expect(formatFlamegraphTokens(12_400)).toBe('12.4k');
    expect(formatFlamegraphTokens(1_500_000)).toBe('1.5M');
  });

  it('computes proportional time rows and axis ticks', () => {
    const layout = computeFlamegraphLayout(sampleTree, 'time', null);
    expect(layout.rows).toHaveLength(3);
    expect(layout.rows[0]?.[0]?.widthPct).toBe(100);
    expect(layout.rows[1]?.map((bar) => bar.widthPct)).toEqual([40, 60]);
    expect(layout.ticks[0]?.label).toBe('0s');
    expect(layout.ticks.at(-1)?.label).toBe('1:40');
  });

  it('zooms into a child node and builds breadcrumbs', () => {
    const layout = computeFlamegraphLayout(sampleTree, 'time', 'turn-1');
    expect(layout.zoomRoot.id).toBe('turn-1');
    expect(layout.breadcrumbs).toEqual([
      { id: 'session', label: 'Whole session' },
      { id: 'turn-1', label: 'Turn 1 · Add selector' },
    ]);
    expect(layout.rows[0]?.[0]?.widthPct).toBe(100);
    expect(layout.rows[1]?.map((bar) => bar.widthPct)).toEqual([25, 75]);
  });

  it('packs token bars proportionally in tokens mode', () => {
    const layout = computeFlamegraphLayout(sampleTree, 'tokens', null);
    expect(layout.hasTokenData).toBe(true);
    expect(layout.rows[1]?.map((bar) => Math.round(bar.widthPct))).toEqual([40, 60]);
  });

  it('stacks overlapping parallel siblings onto separate rows without collision', () => {
    const parallelTree: FlamegraphNode = {
      id: 'session',
      label: 'Session',
      category: 'session',
      startMs: 0,
      endMs: 10_000,
      tokens: 0,
      status: 'done',
      children: [
        {
          id: 'w1',
          label: 'Worker 1',
          category: 'subagent',
          startMs: 0,
          endMs: 8_000,
          tokens: 0,
          status: 'done',
          children: [],
        },
        {
          id: 'w2',
          label: 'Worker 2',
          category: 'subagent',
          startMs: 2_000,
          endMs: 10_000,
          tokens: 0,
          status: 'done',
          children: [],
        },
      ],
    };
    const layout = computeFlamegraphLayout(parallelTree, 'time', null);
    expect(layout.rows).toHaveLength(3);
    expect(layout.rows[1]?.[0]?.node.id).toBe('w1');
    expect(layout.rows[2]?.[0]?.node.id).toBe('w2');
  });
});
