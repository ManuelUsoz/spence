export interface FlowNavNode {
  readonly id: string;
  readonly x: number;
  readonly width: number;
  readonly y: number;
  readonly height: number;
  readonly lane: number;
}

export type FlowNavDirection = 'left' | 'right' | 'up' | 'down';

const compareChronological = (a: FlowNavNode, b: FlowNavNode): number => {
  if (a.x !== b.x) return a.x - b.x;
  if (a.lane !== b.lane) return a.lane - b.lane;
  return a.id.localeCompare(b.id);
};

/**
 * Finds the next focusable pill in `direction`:
 * - `left` / `right`: chronological order `(x, lane, id)`
 * - `up` / `down`: adjacent stacked lane, picking the horizontally nearest pill center
 */
export const findNextNavNode = (
  nodes: ReadonlyArray<FlowNavNode>,
  currentId: string,
  direction: FlowNavDirection,
): FlowNavNode | null => {
  const current = nodes.find((n) => n.id === currentId);
  if (current === undefined) return null;

  if (direction === 'left' || direction === 'right') {
    const ordered = [...nodes].sort(compareChronological);
    const index = ordered.findIndex((n) => n.id === currentId);
    if (index === -1) return null;
    const nextIndex = direction === 'right' ? index + 1 : index - 1;
    return ordered[nextIndex] ?? null;
  }

  const lanes = Array.from(new Set(nodes.map((n) => n.lane))).sort((a, b) => a - b);
  const currentLaneIndex = lanes.indexOf(current.lane);
  if (currentLaneIndex === -1) return null;
  const targetLane = lanes[direction === 'down' ? currentLaneIndex + 1 : currentLaneIndex - 1];
  if (targetLane === undefined) return null;

  const candidates = nodes.filter((n) => n.lane === targetLane);
  if (candidates.length === 0) return null;

  const currentCenter = current.x + current.width / 2;
  let best = candidates[0];
  if (best === undefined) return null;
  let bestDistance = Math.abs(best.x + best.width / 2 - currentCenter);

  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (candidate === undefined) continue;
    const distance = Math.abs(candidate.x + candidate.width / 2 - currentCenter);
    if (distance < bestDistance || (distance === bestDistance && candidate.x < best.x)) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
};

/**
 * Computes the horizontal scroll offset needed to keep `[pillX, pillX + pillWidth]`
 * visible within `[viewportScrollLeft, viewportScrollLeft + viewportWidth]`.
 */
export const computeAutoPanScrollLeft = (
  viewportScrollLeft: number,
  viewportWidth: number,
  pillX: number,
  pillWidth: number,
  padding = 24,
): number => {
  if (viewportWidth <= 0) return viewportScrollLeft;
  const safePadding = Math.min(padding, Math.floor(viewportWidth / 4));
  const leftBound = viewportScrollLeft + safePadding;
  const rightBound = viewportScrollLeft + viewportWidth - safePadding;

  if (pillX < leftBound) {
    return Math.max(0, pillX - safePadding);
  }
  if (pillX + pillWidth > rightBound) {
    return Math.max(0, pillX + pillWidth - viewportWidth + safePadding);
  }
  return viewportScrollLeft;
};
