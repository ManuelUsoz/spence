import { describe, expect, it } from 'vitest';
import {
  computeAutoPanScrollLeft,
  findNextNavNode,
  type FlowNavNode,
} from './navigation';

const node = (id: string, x: number, lane: number, width = 100): FlowNavNode => ({
  id,
  x,
  width,
  y: 36 + lane * 40,
  height: 32,
  lane,
});

describe('flow-timeline navigation', () => {
  it('moves left and right chronologically across pills and stops at boundaries', () => {
    const nodes: ReadonlyArray<FlowNavNode> = [
      node('c', 300, 0),
      node('a', 20, 0),
      node('b', 160, 1),
    ];

    expect(findNextNavNode(nodes, 'a', 'right')?.id).toBe('b');
    expect(findNextNavNode(nodes, 'b', 'right')?.id).toBe('c');
    expect(findNextNavNode(nodes, 'c', 'right')).toBeNull();

    expect(findNextNavNode(nodes, 'c', 'left')?.id).toBe('b');
    expect(findNextNavNode(nodes, 'b', 'left')?.id).toBe('a');
    expect(findNextNavNode(nodes, 'a', 'left')).toBeNull();
  });

  it('moves up and down across stacked lanes to the horizontally nearest pill', () => {
    const nodes: ReadonlyArray<FlowNavNode> = [
      node('lane0-left', 20, 0),
      node('lane0-right', 260, 0),
      node('lane1-mid', 150, 1),
      node('lane2-right', 280, 2),
    ];

    expect(findNextNavNode(nodes, 'lane0-left', 'down')?.id).toBe('lane1-mid');
    expect(findNextNavNode(nodes, 'lane1-mid', 'down')?.id).toBe('lane2-right');
    expect(findNextNavNode(nodes, 'lane2-right', 'down')).toBeNull();

    expect(findNextNavNode(nodes, 'lane2-right', 'up')?.id).toBe('lane1-mid');
    expect(findNextNavNode(nodes, 'lane1-mid', 'up')?.id).toBe('lane0-right');
    expect(findNextNavNode(nodes, 'lane0-right', 'up')).toBeNull();
  });

  it('computes auto-pan scrollLeft only when the focused pill is out of view', () => {
    // Already visible inside [100, 500]
    expect(computeAutoPanScrollLeft(100, 400, 200, 100, 24)).toBe(100);

    // Off to the right
    expect(computeAutoPanScrollLeft(100, 400, 520, 100, 24)).toBe(244);

    // Off to the left
    expect(computeAutoPanScrollLeft(300, 400, 80, 100, 24)).toBe(56);

    // Clamps to 0 at the left edge
    expect(computeAutoPanScrollLeft(100, 400, 10, 100, 24)).toBe(0);
  });
});
