import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  computeFlowLayout,
  type FlowLayoutDivider,
  type FlowLayoutItem,
  type PositionedPill,
} from './layout';
import { computeAutoPanScrollLeft, findNextNavNode, type FlowNavDirection } from './navigation';

export interface FlowTimelineFocusRequest {
  readonly pillId: string | null;
  readonly seq: number;
}

export type FlowPillStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'warning' | 'neutral';

export interface FlowTimelinePill {
  readonly id: string;
  readonly label: string;
  readonly sublabel?: string;
  readonly badge?: string;
  readonly gateId?: string;
  readonly gateLabel?: string;
  readonly rewindable?: boolean;
  readonly rewindLabel?: string;
  readonly jumpable?: boolean;
  readonly jumpLabel?: string;
  readonly status: FlowPillStatus;
  readonly startMs: number;
  readonly endMs: number | null;
  readonly lane?: number;
  readonly selected?: boolean;
  readonly ariaLabel?: string;
}

export interface FlowTimelineDivider {
  readonly id: string;
  readonly atMs: number;
  readonly label: string;
  readonly kind: 'compaction' | 'handoff' | 'cleared';
}

interface RenderPill {
  readonly data: FlowTimelinePill;
  readonly pos: PositionedPill;
}

/** Inline 2px Context usage hairline bar. */
@Component({
  selector: 'app-flow-context-hairline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full' },
  template: `
    <div
      class="bg-border/60 relative h-[2px] w-full overflow-hidden rounded-full"
      data-testid="flow-context-hairline"
      role="progressbar"
      [attr.aria-valuenow]="percent()"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      @if (percent() !== null) {
        <div
          class="h-full rounded-full transition-[width] duration-200"
          [class]="barClass()"
          [style.width.%]="percent()"
        ></div>
      }
    </div>
  `,
})
export class FlowContextHairline {
  readonly usedRatio = input<number | null>(null);

  protected readonly percent = computed(() => {
    const ratio = this.usedRatio();
    if (ratio === null || !Number.isFinite(ratio)) return null;
    return Math.min(100, Math.max(0, Math.round(ratio * 100)));
  });

  protected readonly barClass = computed(() => {
    const pct = this.percent();
    if (pct === null) return 'bg-muted-foreground/40';
    if (pct >= 85) return 'bg-destructive';
    if (pct >= 65) return 'bg-[var(--attention)]';
    return 'bg-foreground/60';
  });
}

/** Pill skeleton shown after ~150ms during initial Flow load. */
@Component({
  selector: 'app-flow-timeline-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block px-4 py-6' },
  template: `
    <div
      class="flex items-center gap-3"
      data-testid="flow-timeline-skeleton"
      aria-busy="true"
      aria-label="Loading flow"
    >
      <div class="bg-muted/70 h-8 w-24 motion-safe:animate-pulse rounded-md"></div>
      <div class="bg-border h-px w-4"></div>
      <div class="bg-muted/70 h-8 w-32 motion-safe:animate-pulse rounded-md"></div>
      <div class="bg-border h-px w-4"></div>
      <div class="bg-muted/70 h-8 w-20 motion-safe:animate-pulse rounded-md"></div>
    </div>
  `,
})
export class FlowTimelineSkeleton {}

/**
 * Presentational horizontal timeline canvas with time-axis grid, idle-gap compression,
 * live `now` playhead, orthogonal rounded SVG connectors, and connected pills with `□` ports.
 */
@Component({
  selector: 'app-flow-timeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block min-h-0 flex-1 overflow-x-auto overflow-y-auto',
    '(wheel)': 'onManualPan()',
    '(pointerdown)': 'onManualPan()',
  },
  template: `
    <div
      class="relative select-none"
      data-testid="flow-timeline-canvas"
      [style.width.px]="layout().totalWidth"
      [style.height.px]="layout().totalHeight"
    >
      <!-- Time-axis grid header -->
      <div
        class="border-border/50 text-muted-foreground pointer-events-none absolute inset-x-0 top-0 h-6 border-b font-mono text-[10px] tabular-nums"
        data-testid="flow-time-axis"
      >
        @for (tick of layout().ticks; track tick.x) {
          <span
            class="absolute top-1 -translate-x-1/2 whitespace-nowrap"
            [style.left.px]="tick.x"
          >
            {{ tick.label }}
          </span>
        }
      </div>

      <!-- Idle-gap compression markers -->
      @for (gap of layout().gaps; track gap.id) {
        <div
          class="border-border/50 text-muted-foreground/70 pointer-events-none absolute top-6 bottom-0 flex items-start justify-center border-x border-dashed bg-muted/20 pt-1 font-mono text-[10px] tabular-nums"
          data-testid="flow-idle-gap"
          [style.left.px]="gap.x"
          [style.width.px]="gap.width"
        >
          <span>{{ gap.label }}</span>
        </div>
      }

      <!-- Muted milestone dividers (Compaction / Summary handoff / Clear) -->
      @for (divider of renderedDividers(); track divider.data.id) {
        <div
          class="pointer-events-none absolute top-6 bottom-0 flex flex-col items-center"
          data-testid="flow-divider"
          [attr.data-divider-kind]="divider.data.kind"
          [style.left.px]="divider.x"
        >
          <div class="border-border h-full border-l border-dashed"></div>
          <span
            class="bg-background text-muted-foreground border-border/60 absolute bottom-1 -translate-x-1/2 rounded border px-1.5 py-0.5 text-[10px] whitespace-nowrap"
          >
            {{ divider.data.label }}
          </span>
        </div>
      }

      <!-- Live now playhead -->
      @if (live()) {
        <div
          class="bg-foreground/40 pointer-events-none absolute top-6 bottom-0 w-px"
          data-testid="flow-now-playhead"
          [style.left.px]="layout().nowX"
        >
          <span
            class="bg-foreground text-background absolute -top-5 -translate-x-1/2 rounded px-1 font-mono text-[9px] leading-4"
          >
            now
          </span>
        </div>
      }

      <!-- Orthogonal rounded SVG connectors -->
      <svg
        class="pointer-events-none absolute inset-0 overflow-visible"
        [attr.width]="layout().totalWidth"
        [attr.height]="layout().totalHeight"
        aria-hidden="true"
      >
        @for (conn of layout().connectors; track conn.id) {
          <path
            [attr.d]="conn.d"
            fill="none"
            class="stroke-border"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        }
      </svg>

      <!-- Connected pills with connector ports -->
      @for (item of renderedPills(); track item.data.id) {
        <button
          type="button"
          data-testid="flow-pill"
          [attr.data-pill-id]="item.data.id"
          [attr.data-pill-status]="item.data.status"
          [attr.aria-label]="item.data.ariaLabel ?? item.data.label"
          [attr.tabindex]="activePillId() === item.data.id ? 0 : -1"
          [style.left.px]="item.pos.x"
          [style.top.px]="item.pos.y"
          [style.width.px]="item.pos.width"
          [style.height.px]="item.pos.height"
          class="group focus-visible:ring-ring absolute flex items-center gap-1.5 rounded-md border px-2 text-left text-xs transition-colors outline-none focus-visible:ring-2"
          [class]="pillClasses(item.data)"
          (focus)="onPillFocus(item.data.id)"
          (keydown)="onPillKeydown($event, item.data.id)"
          (click)="pillClicked.emit(item.data.id)"
        >
          <!-- Left connector port -->
          <span
            aria-hidden="true"
            class="bg-background border-border pointer-events-none absolute -left-[4px] top-1/2 size-[6px] -translate-y-1/2 border"
          ></span>

          @if (item.data.rewindable) {
            <span
              role="button"
              tabindex="0"
              class="text-muted-foreground hover:bg-destructive/15 hover:text-destructive focus-visible:ring-ring shrink-0 rounded px-1 py-0.5 text-[11px] leading-none opacity-0 transition-opacity outline-none group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 focus-visible:ring-1"
              data-testid="flow-rewind-checkpoint"
              [attr.data-turn-id]="item.data.id"
              [attr.aria-label]="item.data.rewindLabel ?? 'Rewind to this Turn'"
              [attr.title]="item.data.rewindLabel ?? 'Rewind to this Turn'"
              (click)="onRewindClick($event, item.data.id)"
              (keydown.enter)="onRewindClick($event, item.data.id)"
              (keydown.space)="onRewindClick($event, item.data.id)"
            >
              ↺
            </span>
          }

          <span class="min-w-0 flex-1 truncate font-medium">{{ item.data.label }}</span>

          @if (item.data.jumpable) {
            <span
              role="button"
              tabindex="0"
              class="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring shrink-0 rounded px-1 py-0.5 text-[11px] leading-none opacity-0 transition-opacity outline-none group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 focus-visible:ring-1"
              data-testid="flow-jump-to-thread"
              [attr.data-turn-id]="item.data.id"
              [attr.aria-label]="item.data.jumpLabel ?? 'Jump to Thread'"
              [attr.title]="item.data.jumpLabel ?? 'Jump to Thread'"
              (click)="onJumpClick($event, item.data.id)"
              (keydown.enter)="onJumpClick($event, item.data.id)"
              (keydown.space)="onJumpClick($event, item.data.id)"
            >
              ↗
            </span>
          }

          @if (item.data.gateLabel; as gateLabel) {
            <span
              role="button"
              tabindex="0"
              class="bg-[var(--attention)]/20 text-[var(--attention)] border-[var(--attention)]/50 hover:bg-[var(--attention)]/30 shrink-0 rounded border px-1 py-0.5 text-[10px] leading-none font-medium"
              data-testid="flow-permission-gate"
              [attr.data-gate-id]="item.data.gateId ?? item.data.id"
              (click)="onGateClick($event, item.data.gateId ?? item.data.id)"
              (keydown.enter)="onGateClick($event, item.data.gateId ?? item.data.id)"
              (keydown.space)="onGateClick($event, item.data.gateId ?? item.data.id)"
            >
              {{ gateLabel }}
            </span>
          }

          @if (item.data.badge; as badge) {
            <span
              class="bg-muted text-muted-foreground shrink-0 rounded px-1 py-0.5 text-[10px] leading-none"
              data-testid="flow-pill-badge"
            >
              {{ badge }}
            </span>
          }

          <!-- Right connector port -->
          <span
            aria-hidden="true"
            class="bg-background border-border pointer-events-none absolute -right-[4px] top-1/2 size-[6px] -translate-y-1/2 border"
          ></span>
        </button>
      }
    </div>
  `,
})
export class FlowTimeline {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly pills = input<ReadonlyArray<FlowTimelinePill>>([]);
  readonly dividers = input<ReadonlyArray<FlowTimelineDivider>>([]);
  readonly nowMs = input<number>(Date.now());
  readonly live = input<boolean>(false);
  readonly followLive = input<boolean>(false);
  readonly focusRequest = input<FlowTimelineFocusRequest | null>(null);

  readonly pillClicked = output<string>();
  readonly gateClicked = output<string>();
  readonly rewindClicked = output<string>();
  readonly jumpClicked = output<string>();
  readonly userPanned = output<void>();
  readonly backRequested = output<void>();

  private readonly focusedPillId = signal<string | null>(null);
  private lastAppliedFocusSeq = 0;

  protected readonly activePillId = computed((): string | null => {
    const rendered = this.renderedPills();
    if (rendered.length === 0) return null;
    const focused = this.focusedPillId();
    if (focused !== null && rendered.some((item) => item.data.id === focused)) {
      return focused;
    }
    const selected = rendered.find((item) => item.data.selected === true);
    if (selected !== undefined) return selected.data.id;
    const running = rendered.find((item) => item.data.status === 'running');
    if (running !== undefined) return running.data.id;
    return rendered[0]?.data.id ?? null;
  });

  constructor() {
    effect(() => {
      if (!this.followLive()) return;
      const targetX = this.layout().nowX;
      const el = this.host.nativeElement;
      if (el.clientWidth > 0) {
        const desiredLeft = Math.max(0, targetX - el.clientWidth + 64);
        el.scrollLeft = desiredLeft;
      }
    });

    effect(() => {
      const req = this.focusRequest();
      const rendered = this.renderedPills();
      if (req === null || req.seq <= this.lastAppliedFocusSeq || rendered.length === 0) return;
      this.lastAppliedFocusSeq = req.seq;
      const targetId =
        req.pillId !== null && rendered.some((item) => item.data.id === req.pillId)
          ? req.pillId
          : untracked(() => this.activePillId());
      if (targetId === null) return;
      untracked(() => {
        this.focusedPillId.set(targetId);
        queueMicrotask(() => this.focusAndPanPill(targetId));
      });
    });
  }

  protected onPillFocus(pillId: string): void {
    this.focusedPillId.set(pillId);
  }

  protected onPillKeydown(event: KeyboardEvent, pillId: string): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      this.backRequested.emit();
      return;
    }

    if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      event.stopPropagation();
      this.pillClicked.emit(pillId);
      return;
    }

    let direction: FlowNavDirection | null = null;
    if (event.key === 'ArrowLeft') direction = 'left';
    else if (event.key === 'ArrowRight') direction = 'right';
    else if (event.key === 'ArrowUp') direction = 'up';
    else if (event.key === 'ArrowDown') direction = 'down';
    if (direction === null) return;

    event.preventDefault();
    event.stopPropagation();

    const nodes = this.renderedPills().map((item) => item.pos);
    const next = findNextNavNode(nodes, pillId, direction);
    if (next === null) return;

    this.focusedPillId.set(next.id);
    if (this.followLive()) {
      this.userPanned.emit();
    }
    this.focusAndPanPill(next.id);
  }

  private focusAndPanPill(pillId: string): void {
    const el = this.host.nativeElement;
    const item = this.renderedPills().find((entry) => entry.data.id === pillId);
    if (item !== undefined) {
      const nextScrollLeft = computeAutoPanScrollLeft(
        el.scrollLeft,
        el.clientWidth,
        item.pos.x,
        item.pos.width,
      );
      if (nextScrollLeft !== el.scrollLeft) {
        el.scrollLeft = nextScrollLeft;
      }
    }
    const buttons = el.querySelectorAll<HTMLButtonElement>('[data-testid="flow-pill"]');
    for (const button of buttons) {
      if (button.getAttribute('data-pill-id') === pillId) {
        button.focus({ preventScroll: true });
        break;
      }
    }
  }

  protected onManualPan(): void {
    if (this.followLive()) {
      this.userPanned.emit();
    }
  }

  protected onGateClick(event: Event, gateId: string): void {
    event.stopPropagation();
    event.preventDefault();
    this.gateClicked.emit(gateId);
  }

  protected onRewindClick(event: Event, pillId: string): void {
    event.stopPropagation();
    event.preventDefault();
    this.rewindClicked.emit(pillId);
  }

  protected onJumpClick(event: Event, pillId: string): void {
    event.stopPropagation();
    event.preventDefault();
    this.jumpClicked.emit(pillId);
  }

  protected readonly layout = computed(() => {
    const items: ReadonlyArray<FlowLayoutItem> = this.pills().map((p) => ({
      id: p.id,
      startMs: p.startMs,
      endMs: p.endMs,
      ...(p.lane === undefined ? {} : { lane: p.lane }),
    }));
    const divs: ReadonlyArray<FlowLayoutDivider> = this.dividers().map((d) => ({
      id: d.id,
      atMs: d.atMs,
    }));
    return computeFlowLayout({
      items,
      dividers: divs,
      nowMs: this.nowMs(),
    });
  });

  protected readonly renderedPills = computed((): ReadonlyArray<RenderPill> => {
    const byId = new Map(this.pills().map((p) => [p.id, p]));
    const result: Array<RenderPill> = [];
    for (const pos of this.layout().pills) {
      const data = byId.get(pos.id);
      if (data !== undefined) result.push({ data, pos });
    }
    return result;
  });

  protected readonly renderedDividers = computed(() => {
    const byId = new Map(this.dividers().map((d) => [d.id, d]));
    const result: Array<{ readonly data: FlowTimelineDivider; readonly x: number }> = [];
    for (const pos of this.layout().dividers) {
      const data = byId.get(pos.id);
      if (data !== undefined) result.push({ data, x: pos.x });
    }
    return result;
  });

  protected pillClasses(pill: FlowTimelinePill): string {
    const selected = pill.selected === true ? 'ring-1 ring-ring ' : '';
    switch (pill.status) {
      case 'running':
        return `${selected}bg-card text-foreground border-foreground/40`;
      case 'failed':
        return `${selected}bg-destructive/10 text-destructive border-destructive/40`;
      case 'warning':
        return `${selected}bg-[color-mix(in_oklch,var(--attention)_12%,transparent)] text-[var(--attention)] border-[var(--attention)]/40`;
      case 'cancelled':
        return `${selected}bg-muted/50 text-muted-foreground border-border/70`;
      case 'done':
      case 'neutral':
        return `${selected}bg-card text-foreground border-border hover:bg-muted/60`;
    }
  }
}
