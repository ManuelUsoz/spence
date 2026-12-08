import { describe, expect, it } from 'vitest';
import { computeFlowLayout, formatElapsedMs, type FlowLayoutItem } from './layout';

describe('computeFlowLayout', () => {
  it('returns an empty layout when there are no items', () => {
    const layout = computeFlowLayout({
      items: [],
      dividers: [],
      nowMs: 10_000,
    });

    expect(layout.pills).toEqual([]);
    expect(layout.connectors).toEqual([]);
    expect(layout.dividers).toEqual([]);
    expect(layout.gaps).toEqual([]);
    expect(layout.ticks.length).toBeGreaterThanOrEqual(1);
    expect(layout.ticks[0]?.label).toBe('0:00');
  });

  it('enforces minimum readable pill width and connects consecutive pills with orthogonal rounded paths', () => {
    const items: ReadonlyArray<FlowLayoutItem> = [
      { id: 't1', startMs: 1_000, endMs: 1_500 }, // 0.5s -> clamped to minPillWidth
      { id: 't2', startMs: 2_000, endMs: 12_000 }, // 10s -> wider than minPillWidth
    ];

    const layout = computeFlowLayout({
      items,
      dividers: [],
      nowMs: 15_000,
      minPillWidth: 88,
      pxPerSec: 12,
      pillGapPx: 16,
    });

    expect(layout.pills).toHaveLength(2);
    const [p1, p2] = layout.pills;
    expect(p1?.width).toBeGreaterThanOrEqual(88);
    expect(p2?.width).toBeGreaterThanOrEqual(120);
    // p2 must never overlap p1 even when p1 was expanded to minPillWidth
    expect(p2!.x).toBeGreaterThanOrEqual(p1!.x + p1!.width + 16);

    expect(layout.connectors).toHaveLength(1);
    expect(layout.connectors[0]).toMatchObject({
      fromId: 't1',
      toId: 't2',
    });
    expect(layout.connectors[0]?.d).toContain('M ');
  });

  it('compresses long idle gaps between pills and records gap markers', () => {
    const items: ReadonlyArray<FlowLayoutItem> = [
      { id: 't1', startMs: 0, endMs: 5_000 },
      // 10 minute idle gap (600,000 ms)
      { id: 't2', startMs: 605_000, endMs: 610_000 },
    ];

    const layout = computeFlowLayout({
      items,
      dividers: [],
      nowMs: 610_000,
      pxPerSec: 10,
      idleGapThresholdMs: 30_000,
      compressedGapPx: 48,
    });

    expect(layout.gaps).toHaveLength(1);
    expect(layout.gaps[0]?.durationMs).toBe(600_000);
    // Without compression, 600s * 10px/s = 6000px. With compression, totalWidth is compact.
    expect(layout.totalWidth).toBeLessThan(500);
  });

  it('positions milestone dividers and live now playhead along the compressed time axis', () => {
    const items: ReadonlyArray<FlowLayoutItem> = [
      { id: 't1', startMs: 0, endMs: 5_000 },
      { id: 't2', startMs: 10_000, endMs: null }, // running
    ];

    const layout = computeFlowLayout({
      items,
      dividers: [{ id: 'd1', atMs: 7_500 }],
      nowMs: 20_000,
    });

    expect(layout.dividers).toHaveLength(1);
    const [p1, p2] = layout.pills;
    const [d1] = layout.dividers;
    expect(d1!.x).toBeGreaterThan(p1!.x);
    expect(d1!.x).toBeLessThanOrEqual(p2!.x);
    expect(p2?.running).toBe(true);
    expect(layout.nowX).toBeGreaterThanOrEqual(p2!.x + p2!.width);
  });

  it('formats elapsed milliseconds as m:ss or h:mm:ss', () => {
    expect(formatElapsedMs(0)).toBe('0:00');
    expect(formatElapsedMs(65_000)).toBe('1:05');
    expect(formatElapsedMs(3_661_000)).toBe('1:01:01');
  });
});
