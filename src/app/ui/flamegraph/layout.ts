export type FlamegraphMode = 'time' | 'tokens';

export type FlamegraphCategory =
  | 'session'
  | 'turn'
  | 'model'
  | 'tool'
  | 'subagent'
  | 'waiting';

export type FlamegraphStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'waiting';

export interface FlamegraphTokenBreakdown {
  readonly input?: number;
  readonly output?: number;
  readonly cached?: number;
  readonly thought?: number;
}

export interface FlamegraphNode {
  readonly id: string;
  readonly label: string;
  readonly category: FlamegraphCategory;
  readonly startMs: number;
  readonly endMs: number;
  readonly tokens: number;
  readonly status: FlamegraphStatus;
  readonly subtitle?: string;
  readonly tokenBreakdown?: FlamegraphTokenBreakdown;
  readonly children: ReadonlyArray<FlamegraphNode>;
}

export interface FlamegraphBar {
  readonly node: FlamegraphNode;
  readonly row: number;
  readonly leftPct: number;
  readonly widthPct: number;
  readonly valueLabel: string;
  readonly sharePct: number;
}

export interface FlamegraphAxisTick {
  readonly pct: number;
  readonly label: string;
}

export interface FlamegraphBreadcrumb {
  readonly id: string;
  readonly label: string;
}

export interface FlamegraphLayout {
  readonly zoomRoot: FlamegraphNode;
  readonly breadcrumbs: ReadonlyArray<FlamegraphBreadcrumb>;
  readonly ticks: ReadonlyArray<FlamegraphAxisTick>;
  readonly rows: ReadonlyArray<ReadonlyArray<FlamegraphBar>>;
  readonly totalValue: number;
  readonly totalLabel: string;
  readonly hasTokenData: boolean;
}

/** Formats milliseconds into concise flamegraph time labels (`0s`, `41s`, `1:28`, `4:52`). */
export const formatFlamegraphDuration = (ms: number): string => {
  const clamped = Math.max(0, Math.round(ms));
  if (clamped < 1_000) {
    return clamped === 0 ? '0s' : `${(clamped / 1_000).toFixed(1)}s`;
  }
  const totalSeconds = Math.round(clamped / 1_000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
};

/** Formats token counts compactly (`0`, `850`, `12.4k`, `1.2M`). */
export const formatFlamegraphTokens = (tokens: number): string => {
  const clamped = Math.max(0, Math.round(tokens));
  if (clamped < 1_000) return `${clamped}`;
  if (clamped < 1_000_000) {
    const k = clamped / 1_000;
    return k >= 100 ? `${Math.round(k)}k` : `${k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  const m = clamped / 1_000_000;
  return `${m.toFixed(1).replace(/\.0$/, '')}M`;
};

const findNodePath = (
  node: FlamegraphNode,
  targetId: string,
  acc: ReadonlyArray<FlamegraphNode>,
): ReadonlyArray<FlamegraphNode> | null => {
  const next = [...acc, node];
  if (node.id === targetId) return next;
  for (const child of node.children) {
    const found = findNodePath(child, targetId, next);
    if (found !== null) return found;
  }
  return null;
};

const buildAxisTicks = (totalValue: number, mode: FlamegraphMode): ReadonlyArray<FlamegraphAxisTick> => {
  if (totalValue <= 0) {
    return [{ pct: 0, label: mode === 'time' ? '0s' : '0' }];
  }
  if (mode === 'time') {
    const totalSec = totalValue / 1_000;
    const stepChoices = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    const stepSec =
      stepChoices.find((candidate) => totalSec / candidate <= 6) ??
      Math.ceil(totalSec / 5 / 60) * 60;
    const ticks: FlamegraphAxisTick[] = [{ pct: 0, label: '0s' }];
    for (let s = stepSec; s < totalSec * 0.92; s += stepSec) {
      ticks.push({
        pct: (s / totalSec) * 100,
        label: formatFlamegraphDuration(s * 1_000),
      });
    }
    ticks.push({ pct: 100, label: formatFlamegraphDuration(totalValue) });
    return ticks;
  }

  const ticks: FlamegraphAxisTick[] = [{ pct: 0, label: '0' }];
  const segments = 4;
  for (let i = 1; i < segments; i++) {
    const ratio = i / segments;
    ticks.push({
      pct: ratio * 100,
      label: formatFlamegraphTokens(totalValue * ratio),
    });
  }
  ticks.push({ pct: 100, label: formatFlamegraphTokens(totalValue) });
  return ticks;
};

interface MutableRow {
  bars: FlamegraphBar[];
}

/**
 * Computes top-down icicle flamegraph rows, percentages, breadcrumbs, and axis ticks
 * for either `time` (wall time) or `tokens` mode.
 */
export const computeFlamegraphLayout = (
  root: FlamegraphNode,
  mode: FlamegraphMode,
  zoomId: string | null,
): FlamegraphLayout => {
  const path = zoomId === null ? [root] : (findNodePath(root, zoomId, []) ?? [root]);
  const zoomRoot = path.at(-1) ?? root;
  const breadcrumbs: FlamegraphBreadcrumb[] = path.map((node, index) => ({
    id: node.id,
    label: index === 0 ? 'Whole session' : node.label,
  }));

  const hasTokenData = root.tokens > 0;
  const spanStart = zoomRoot.startMs;
  const totalTimeMs = Math.max(1, zoomRoot.endMs - zoomRoot.startMs);
  const totalValue = mode === 'time' ? totalTimeMs : Math.max(1, zoomRoot.tokens);
  const totalLabel =
    mode === 'time'
      ? formatFlamegraphDuration(Math.max(0, zoomRoot.endMs - zoomRoot.startMs))
      : formatFlamegraphTokens(zoomRoot.tokens);

  const rowMap = new Map<number, MutableRow>();
  const ensureRow = (rowIndex: number): MutableRow => {
    let row = rowMap.get(rowIndex);
    if (row === undefined) {
      row = { bars: [] };
      rowMap.set(rowIndex, row);
    }
    return row;
  };

  const overlapsRow = (rowIndex: number, leftPct: number, rightPct: number): boolean => {
    const row = rowMap.get(rowIndex);
    if (row === undefined) return false;
    return row.bars.some(
      (bar) => leftPct < bar.leftPct + bar.widthPct - 0.05 && rightPct > bar.leftPct + 0.05,
    );
  };

  const placeTimeNode = (node: FlamegraphNode, minRow: number): void => {
    const rawLeft = ((node.startMs - spanStart) / totalTimeMs) * 100;
    const rawRight = ((node.endMs - spanStart) / totalTimeMs) * 100;
    const leftPct = Math.max(0, Math.min(100, rawLeft));
    const rightPct = Math.max(leftPct, Math.min(100, rawRight));
    const widthPct = Math.max(0, rightPct - leftPct);
    if (widthPct <= 0 && node.id !== zoomRoot.id) return;

    let targetRow = minRow;
    while (overlapsRow(targetRow, leftPct, leftPct + widthPct)) {
      targetRow++;
    }
    const durationMs = Math.max(0, node.endMs - node.startMs);
    ensureRow(targetRow).bars.push({
      node,
      row: targetRow,
      leftPct,
      widthPct: node.id === zoomRoot.id ? 100 : widthPct,
      valueLabel: formatFlamegraphDuration(durationMs),
      sharePct: Math.min(100, Math.round((durationMs / totalTimeMs) * 100)),
    });

    const sortedChildren = [...node.children].sort((a, b) => a.startMs - b.startMs);
    for (const child of sortedChildren) {
      placeTimeNode(child, targetRow + 1);
    }
  };

  const placeTokenNode = (
    node: FlamegraphNode,
    rowIndex: number,
    leftPct: number,
    widthPct: number,
  ): void => {
    if (widthPct <= 0 && node.id !== zoomRoot.id) return;
    ensureRow(rowIndex).bars.push({
      node,
      row: rowIndex,
      leftPct,
      widthPct: node.id === zoomRoot.id ? 100 : widthPct,
      valueLabel: formatFlamegraphTokens(node.tokens),
      sharePct: zoomRoot.tokens > 0 ? Math.min(100, Math.round((node.tokens / zoomRoot.tokens) * 100)) : 0,
    });

    if (node.children.length === 0 || node.tokens <= 0) return;
    const positiveChildren = node.children.filter((child) => child.tokens > 0);
    if (positiveChildren.length === 0) return;
    const childSum = positiveChildren.reduce((sum, child) => sum + child.tokens, 0);
    const denom = Math.max(node.tokens, childSum);
    let cursor = leftPct;
    for (const child of positiveChildren) {
      const childWidth = (child.tokens / denom) * widthPct;
      placeTokenNode(child, rowIndex + 1, cursor, childWidth);
      cursor += childWidth;
    }
  };

  if (mode === 'time') {
    placeTimeNode(zoomRoot, 0);
  } else {
    placeTokenNode(zoomRoot, 0, 0, 100);
  }

  const maxRow = Array.from(rowMap.keys()).reduce((max, key) => Math.max(max, key), 0);
  const rows: ReadonlyArray<FlamegraphBar>[] = [];
  for (let i = 0; i <= maxRow; i++) {
    const bars = rowMap.get(i)?.bars ?? [];
    bars.sort((a, b) => a.leftPct - b.leftPct);
    rows.push(bars);
  }

  return {
    zoomRoot,
    breadcrumbs,
    ticks: buildAxisTicks(mode === 'time' ? Math.max(0, zoomRoot.endMs - zoomRoot.startMs) : zoomRoot.tokens, mode),
    rows,
    totalValue,
    totalLabel,
    hasTokenData,
  };
};
