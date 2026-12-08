/** Pure coordinate and idle-gap compression layout engine for `@ui/flow-timeline`. */

export interface FlowLayoutItem {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number | null;
  readonly lane?: number;
}

export interface FlowLayoutDivider {
  readonly id: string;
  readonly atMs: number;
}

export interface FlowLayoutOptions {
  readonly items: ReadonlyArray<FlowLayoutItem>;
  readonly dividers: ReadonlyArray<FlowLayoutDivider>;
  readonly nowMs: number;
  readonly minPillWidth?: number;
  readonly pxPerSec?: number;
  readonly idleGapThresholdMs?: number;
  readonly compressedGapPx?: number;
  readonly pillGapPx?: number;
  readonly paddingLeft?: number;
  readonly paddingRight?: number;
  readonly laneHeight?: number;
  readonly pillHeight?: number;
  readonly topOffset?: number;
}

export interface PositionedPill {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly lane: number;
  readonly startMs: number;
  readonly endMs: number | null;
  readonly running: boolean;
}

export interface PositionedConnector {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly d: string;
}

export interface PositionedDivider {
  readonly id: string;
  readonly x: number;
  readonly atMs: number;
}

export interface PositionedGap {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly x: number;
  readonly width: number;
  readonly durationMs: number;
  readonly label: string;
}

export interface TimeAxisTick {
  readonly x: number;
  readonly elapsedMs: number;
  readonly label: string;
}

export interface FlowLayoutResult {
  readonly originMs: number;
  readonly pills: ReadonlyArray<PositionedPill>;
  readonly connectors: ReadonlyArray<PositionedConnector>;
  readonly dividers: ReadonlyArray<PositionedDivider>;
  readonly gaps: ReadonlyArray<PositionedGap>;
  readonly ticks: ReadonlyArray<TimeAxisTick>;
  readonly nowX: number;
  readonly totalWidth: number;
  readonly totalHeight: number;
}

interface TimeSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly startX: number;
  readonly endX: number;
  readonly compressed: boolean;
}

const DEFAULT_MIN_PILL_WIDTH = 96;
const DEFAULT_PX_PER_SEC = 10;
const DEFAULT_IDLE_GAP_THRESHOLD_MS = 30_000;
const DEFAULT_COMPRESSED_GAP_PX = 44;
const DEFAULT_PILL_GAP_PX = 16;
const DEFAULT_PADDING_LEFT = 16;
const DEFAULT_PADDING_RIGHT = 32;
const DEFAULT_LANE_HEIGHT = 44;
const DEFAULT_PILL_HEIGHT = 32;
const DEFAULT_TOP_OFFSET = 28;
const CONNECTOR_RADIUS = 6;

export const formatElapsedMs = (elapsedMs: number): string => {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    const mm = String(minutes).padStart(2, '0');
    return `${hours}:${mm}:${ss}`;
  }
  return `${minutes}:${ss}`;
};

export const formatGapDuration = (durationMs: number): string => {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
};

const buildOrthogonalPath = (x1: number, y1: number, x2: number, y2: number): string => {
  if (Math.abs(y1 - y2) < 0.5) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const midX = x1 + (x2 - x1) / 2;
  const dy = y2 - y1;
  const r = Math.min(CONNECTOR_RADIUS, Math.abs(midX - x1), Math.abs(x2 - midX), Math.abs(dy) / 2);
  const dir = dy > 0 ? 1 : -1;
  return [
    `M ${x1} ${y1}`,
    `L ${midX - r} ${y1}`,
    `Q ${midX} ${y1} ${midX} ${y1 + dir * r}`,
    `L ${midX} ${y2 - dir * r}`,
    `Q ${midX} ${y2} ${midX + r} ${y2}`,
    `L ${x2} ${y2}`,
  ].join(' ');
};

export const computeFlowLayout = (options: FlowLayoutOptions): FlowLayoutResult => {
  const minPillWidth = options.minPillWidth ?? DEFAULT_MIN_PILL_WIDTH;
  const pxPerSec = options.pxPerSec ?? DEFAULT_PX_PER_SEC;
  const idleGapThresholdMs = options.idleGapThresholdMs ?? DEFAULT_IDLE_GAP_THRESHOLD_MS;
  const compressedGapPx = options.compressedGapPx ?? DEFAULT_COMPRESSED_GAP_PX;
  const pillGapPx = options.pillGapPx ?? DEFAULT_PILL_GAP_PX;
  const paddingLeft = options.paddingLeft ?? DEFAULT_PADDING_LEFT;
  const paddingRight = options.paddingRight ?? DEFAULT_PADDING_RIGHT;
  const laneHeight = options.laneHeight ?? DEFAULT_LANE_HEIGHT;
  const pillHeight = options.pillHeight ?? DEFAULT_PILL_HEIGHT;
  const topOffset = options.topOffset ?? DEFAULT_TOP_OFFSET;

  if (options.items.length === 0) {
    return {
      originMs: options.nowMs,
      pills: [],
      connectors: [],
      dividers: [],
      gaps: [],
      ticks: [{ x: paddingLeft, elapsedMs: 0, label: '0:00' }],
      nowX: paddingLeft,
      totalWidth: paddingLeft + paddingRight,
      totalHeight: topOffset + laneHeight,
    };
  }

  const sorted = [...options.items].sort((a, b) => a.startMs - b.startMs);
  const firstItem = sorted[0];
  const originMs = firstItem !== undefined ? firstItem.startMs : options.nowMs;

  // Build active intervals to detect idle gaps exceeding idleGapThresholdMs.
  const intervals: Array<{ start: number; end: number }> = [];
  for (const item of sorted) {
    const start = Math.max(originMs, item.startMs);
    const end = Math.max(start, item.endMs ?? options.nowMs);
    const prev = intervals[intervals.length - 1];
    if (prev !== undefined && start <= prev.end) {
      prev.end = Math.max(prev.end, end);
    } else {
      intervals.push({ start, end });
    }
  }

  // Build piecewise linear time -> x mapping with compressed idle gaps.
  const segments: Array<TimeSegment> = [];
  const gaps: Array<PositionedGap> = [];
  let cursorMs = originMs;
  let cursorX = paddingLeft;

  const pushLinear = (startMs: number, endMs: number) => {
    const durationMs = Math.max(0, endMs - startMs);
    const width = (durationMs / 1000) * pxPerSec;
    segments.push({
      startMs,
      endMs,
      startX: cursorX,
      endX: cursorX + width,
      compressed: false,
    });
    cursorMs = endMs;
    cursorX += width;
  };

  for (let i = 0; i < intervals.length; i += 1) {
    const interval = intervals[i];
    if (interval === undefined) continue;
    if (interval.start > cursorMs) {
      const gapMs = interval.start - cursorMs;
      if (gapMs >= idleGapThresholdMs) {
        const gapStartX = cursorX;
        segments.push({
          startMs: cursorMs,
          endMs: interval.start,
          startX: gapStartX,
          endX: gapStartX + compressedGapPx,
          compressed: true,
        });
        gaps.push({
          id: `gap-${i}`,
          startMs: cursorMs,
          endMs: interval.start,
          x: gapStartX,
          width: compressedGapPx,
          durationMs: gapMs,
          label: formatGapDuration(gapMs),
        });
        cursorMs = interval.start;
        cursorX += compressedGapPx;
      } else {
        pushLinear(cursorMs, interval.start);
      }
    }
    pushLinear(interval.start, interval.end);
  }

  const endHorizonMs = Math.max(cursorMs, options.nowMs);
  if (endHorizonMs > cursorMs) {
    const tailGapMs = endHorizonMs - cursorMs;
    if (tailGapMs >= idleGapThresholdMs) {
      const gapStartX = cursorX;
      segments.push({
        startMs: cursorMs,
        endMs: endHorizonMs,
        startX: gapStartX,
        endX: gapStartX + compressedGapPx,
        compressed: true,
      });
      gaps.push({
        id: 'gap-tail',
        startMs: cursorMs,
        endMs: endHorizonMs,
        x: gapStartX,
        width: compressedGapPx,
        durationMs: tailGapMs,
        label: formatGapDuration(tailGapMs),
      });
      cursorMs = endHorizonMs;
      cursorX += compressedGapPx;
    } else {
      pushLinear(cursorMs, endHorizonMs);
    }
  }

  const timeToX = (ms: number): number => {
    if (ms <= originMs) return paddingLeft;
    for (const seg of segments) {
      if (ms <= seg.endMs) {
        const span = seg.endMs - seg.startMs;
        if (span <= 0) return seg.startX;
        const ratio = (ms - seg.startMs) / span;
        return seg.startX + ratio * (seg.endX - seg.startX);
      }
    }
    return cursorX;
  };

  // Position pills, enforcing minPillWidth and non-overlapping spacing per lane.
  const laneRightEdge = new Map<number, number>();
  const pills: Array<PositionedPill> = [];
  let maxLane = 0;
  let maxPillRight = paddingLeft;

  for (const item of sorted) {
    const lane = item.lane ?? 0;
    if (lane > maxLane) maxLane = lane;
    const rawStartX = timeToX(item.startMs);
    const rawEndX = timeToX(item.endMs ?? options.nowMs);
    const prevRight = laneRightEdge.get(lane);
    const x = prevRight === undefined ? rawStartX : Math.max(rawStartX, prevRight + pillGapPx);
    const width = Math.max(minPillWidth, rawEndX - rawStartX);
    const y = topOffset + lane * laneHeight;
    laneRightEdge.set(lane, x + width);
    if (x + width > maxPillRight) maxPillRight = x + width;

    pills.push({
      id: item.id,
      x,
      y,
      width,
      height: pillHeight,
      lane,
      startMs: item.startMs,
      endMs: item.endMs,
      running: item.endMs === null,
    });
  }

  // Build orthogonal rounded connectors between consecutive pills in chronological order.
  const connectors: Array<PositionedConnector> = [];
  for (let i = 1; i < pills.length; i += 1) {
    const prev = pills[i - 1];
    const curr = pills[i];
    if (prev === undefined || curr === undefined) continue;
    const x1 = prev.x + prev.width;
    const y1 = prev.y + prev.height / 2;
    const x2 = curr.x;
    const y2 = curr.y + curr.height / 2;
    connectors.push({
      id: `${prev.id}->${curr.id}`,
      fromId: prev.id,
      toId: curr.id,
      d: buildOrthogonalPath(x1, y1, x2, y2),
    });
  }

  // Position milestone dividers between surrounding pills when pills shifted right due to minPillWidth.
  const dividers: Array<PositionedDivider> = options.dividers.map((div) => {
    const baseX = timeToX(div.atMs);
    let x = baseX;
    for (let i = 0; i < pills.length; i += 1) {
      const p = pills[i];
      if (p === undefined) continue;
      if (div.atMs >= p.startMs && (p.endMs === null || div.atMs >= p.endMs)) {
        const next = pills[i + 1];
        if (next !== undefined && div.atMs <= next.startMs) {
          x = (p.x + p.width + next.x) / 2;
          break;
        }
        x = Math.max(x, p.x + p.width + pillGapPx / 2);
      }
    }
    return { id: div.id, x, atMs: div.atMs };
  });

  const nowX = Math.max(timeToX(options.nowMs), maxPillRight);
  const totalWidth = Math.max(nowX + paddingRight, paddingLeft + paddingRight);
  const totalHeight = topOffset + (maxLane + 1) * laneHeight + 12;

  // Build readable time-axis ticks starting at 0:00.
  const ticks: Array<TimeAxisTick> = [{ x: paddingLeft, elapsedMs: 0, label: '0:00' }];
  for (const pill of pills) {
    const elapsedMs = Math.max(0, pill.startMs - originMs);
    const lastTick = ticks[ticks.length - 1];
    if (lastTick !== undefined && pill.x - lastTick.x >= 72) {
      ticks.push({
        x: pill.x,
        elapsedMs,
        label: formatElapsedMs(elapsedMs),
      });
    }
  }

  return {
    originMs,
    pills,
    connectors,
    dividers,
    gaps,
    ticks,
    nowX,
    totalWidth,
    totalHeight,
  };
};
