import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
} from '@angular/core';
import {
  computeFlamegraphLayout,
  formatFlamegraphDuration,
  formatFlamegraphTokens,
  type FlamegraphBar,
  type FlamegraphCategory,
  type FlamegraphMode,
  type FlamegraphNode,
} from './layout';

/**
 * Pure presentational top-down icicle flamegraph for visualizing where a Session
 * and its Subagents spent wall time or tokens.
 */
@Component({
  selector: 'app-flamegraph',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col overflow-hidden' },
  template: `
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden p-3" data-testid="flamegraph">
      @if (layout(); as fg) {
        <!-- Top bar: Time/Tokens toggle, breadcrumbs, legend -->
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <div
              class="bg-muted inline-flex rounded-lg p-0.5 text-xs"
              role="group"
              aria-label="Flamegraph metric"
              i18n-aria-label
            >
              <button
                type="button"
                class="rounded-md px-2.5 py-1 text-xs transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                [class.bg-background]="mode() === 'time'"
                [class.text-foreground]="mode() === 'time'"
                [class.shadow-xs]="mode() === 'time'"
                [class.font-medium]="mode() === 'time'"
                [class.text-muted-foreground]="mode() !== 'time'"
                [attr.aria-pressed]="mode() === 'time'"
                data-testid="flamegraph-mode-time"
                (click)="modeChange.emit('time')"
                i18n
              >
                Time
              </button>
              <button
                type="button"
                class="rounded-md px-2.5 py-1 text-xs transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                [class.bg-background]="mode() === 'tokens'"
                [class.text-foreground]="mode() === 'tokens'"
                [class.shadow-xs]="mode() === 'tokens'"
                [class.font-medium]="mode() === 'tokens'"
                [class.text-muted-foreground]="mode() !== 'tokens'"
                [attr.aria-pressed]="mode() === 'tokens'"
                data-testid="flamegraph-mode-tokens"
                (click)="modeChange.emit('tokens')"
                i18n
              >
                Tokens
              </button>
            </div>

            <nav
              class="flex min-w-0 items-center gap-1 text-xs"
              aria-label="Flamegraph zoom"
              i18n-aria-label
              data-testid="flamegraph-breadcrumbs"
            >
              @for (crumb of fg.breadcrumbs; track crumb.id; let isLast = $last) {
                @if (!$first) {
                  <span class="text-muted-foreground" aria-hidden="true">›</span>
                }
                @if (isLast) {
                  <span class="text-foreground truncate font-medium">{{ crumb.label }}</span>
                } @else {
                  <button
                    type="button"
                    class="text-muted-foreground hover:text-foreground truncate underline-offset-2 hover:underline"
                    (click)="zoomTo(crumb.id)"
                  >
                    {{ crumb.label }}
                  </button>
                }
              }
            </nav>
          </div>

          <div
            class="text-muted-foreground flex flex-wrap items-center gap-3 text-[11px]"
            data-testid="flamegraph-legend"
          >
            <span class="inline-flex items-center gap-1.5">
              <span
                class="size-2.5 rounded-[3px] border border-[var(--flow-turn)] bg-[color-mix(in_oklch,var(--flow-turn)_22%,transparent)]"
                aria-hidden="true"
              ></span>
              <span i18n>Turn</span>
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span
                class="size-2.5 rounded-[3px] border border-[var(--flow-model)] bg-[color-mix(in_oklch,var(--flow-model)_22%,transparent)]"
                aria-hidden="true"
              ></span>
              <span i18n>Model</span>
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span
                class="size-2.5 rounded-[3px] border border-[var(--flow-tool)] bg-[color-mix(in_oklch,var(--flow-tool)_22%,transparent)]"
                aria-hidden="true"
              ></span>
              <span i18n>Tool</span>
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span
                class="size-2.5 rounded-[3px] border border-[var(--flow-worker)] bg-[color-mix(in_oklch,var(--flow-worker)_22%,transparent)]"
                aria-hidden="true"
              ></span>
              <span i18n>Subagent</span>
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span
                class="size-2.5 rounded-[3px] border border-[var(--flow-waiting)] bg-[color-mix(in_oklch,var(--flow-waiting)_22%,transparent)]"
                aria-hidden="true"
              ></span>
              <span i18n>Waiting on you</span>
            </span>
          </div>
        </div>

        @if (mode() === 'tokens' && !fg.hasTokenData) {
          <div
            class="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-1 py-8 text-center text-xs"
            data-testid="flamegraph-no-tokens"
          >
            <p class="text-foreground/80 font-medium" i18n>No token usage reported yet</p>
            <p i18n>Token widths appear once the Agent reports Turn usage.</p>
          </div>
        } @else {
          <!-- Axis ruler -->
          <div
            class="border-border/60 relative mb-2 h-5 shrink-0 border-b"
            aria-hidden="true"
            data-testid="flamegraph-axis"
          >
            @for (tick of fg.ticks; track $index; let isLast = $last) {
              <div
                class="absolute top-0 bottom-0 flex flex-col justify-between"
                [style.left.%]="tick.pct"
                [class.-translate-x-full]="isLast"
              >
                <span
                  class="text-muted-foreground font-mono text-[10px] leading-none tabular-nums"
                  [class.pl-1]="!isLast"
                  [class.pr-1]="isLast"
                  >{{ tick.label }}</span
                >
                <span class="bg-border/70 h-1.5 w-px" [class.self-end]="isLast"></span>
              </div>
            }
          </div>

          <!-- Icicle rows -->
          <div
            class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5"
            data-testid="flamegraph-rows"
          >
            @for (row of fg.rows; track $index) {
              <div class="relative h-8 shrink-0">
                @for (bar of row; track bar.node.id) {
                  <button
                    type="button"
                    class="absolute top-0 bottom-0 flex items-center justify-between gap-1 overflow-hidden rounded-md border px-2 text-left text-xs transition-[filter,transform] duration-150 ease-[var(--ease-out)] hover:brightness-105 active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    [class]="barClasses(bar)"
                    [class.ring-2]="selectedId() === bar.node.id"
                    [class.ring-ring]="selectedId() === bar.node.id"
                    [style.left.%]="bar.leftPct"
                    [style.width.%]="bar.widthPct"
                    [style.background-image]="barBackgroundImage(bar.node.category)"
                    [attr.data-testid]="'flamegraph-bar'"
                    [attr.data-node-id]="bar.node.id"
                    [attr.data-category]="bar.node.category"
                    [attr.aria-label]="barAriaLabel(bar)"
                    (mouseenter)="hoveredBar.set(bar)"
                    (mouseleave)="hoveredBar.set(null)"
                    (focus)="hoveredBar.set(bar)"
                    (blur)="hoveredBar.set(null)"
                    (click)="onBarClick(bar)"
                    (dblclick)="onBarDoubleClick(bar)"
                  >
                    <span class="min-w-0 truncate font-normal">
                      @if (bar.node.category === 'session') {
                        {{ bar.node.label }} · {{ fg.totalLabel }}
                      } @else {
                        {{ bar.node.label }}
                      }
                    </span>
                    @if (bar.node.category !== 'session' && bar.widthPct >= 10) {
                      <span
                        class="text-muted-foreground shrink-0 text-[11px] tabular-nums"
                        >{{ bar.valueLabel }}</span
                      >
                    }
                  </button>
                }
              </div>
            }
          </div>

          <!-- Hover summary strip or footer caption -->
          <div
            class="border-border/50 mt-2 flex min-h-6 shrink-0 items-center justify-between gap-2 border-t pt-2 text-[11px]"
            data-testid="flamegraph-footer"
          >
            @if (hoveredBar(); as hovered) {
              <div
                class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-foreground"
                data-testid="flamegraph-hover-summary"
              >
                <span class="truncate font-medium">{{ hovered.node.label }}</span>
                <span class="text-muted-foreground">· {{ categoryLabel(hovered.node.category) }}</span>
                <span class="text-muted-foreground tabular-nums">
                  · {{ formatDuration(hovered.node.endMs - hovered.node.startMs) }}
                  @if (mode() === 'time') {
                    ({{ hovered.sharePct }}%)
                  }
                </span>
                @if (hovered.node.tokens > 0) {
                  <span class="text-muted-foreground tabular-nums">
                    · {{ formatTokens(hovered.node.tokens) }} tokens
                  </span>
                }
                @if (hovered.node.status === 'failed') {
                  <span class="text-destructive" i18n>· Failed</span>
                } @else if (hovered.node.status === 'running') {
                  <span class="text-[var(--working)]" i18n>· Running</span>
                }
              </div>
            } @else {
              <span class="text-muted-foreground">
                @if (mode() === 'time') {
                  <ng-container i18n
                    >Bars run left to right in the order they happened; width is wall time. Hover
                    for a summary, click to inspect, double-click to zoom.</ng-container
                  >
                } @else {
                  <ng-container i18n
                    >Bars run left to right in the order they happened; width is tokens. Hover for
                    a summary, click to inspect, double-click to zoom.</ng-container
                  >
                }
              </span>
            }
          </div>
        }
      }
    </div>
  `,
})
export class Flamegraph {
  readonly root = input<FlamegraphNode | null>(null);
  readonly mode = input<FlamegraphMode>('time');
  readonly selectedId = input<string | null>(null);
  readonly live = input<boolean>(false);

  readonly modeChange = output<FlamegraphMode>();
  readonly nodeSelected = output<FlamegraphNode>();

  protected readonly zoomId = signal<string | null>(null);
  protected readonly hoveredBar = signal<FlamegraphBar | null>(null);

  protected readonly layout = computed(() => {
    const r = this.root();
    if (r === null) return null;
    return computeFlamegraphLayout(r, this.mode(), this.zoomId());
  });

  resetZoom(): void {
    this.zoomId.set(null);
  }

  protected zoomTo(id: string): void {
    const r = this.root();
    if (r !== null && id === r.id) {
      this.zoomId.set(null);
    } else {
      this.zoomId.set(id);
    }
  }

  protected onBarClick(bar: FlamegraphBar): void {
    this.nodeSelected.emit(bar.node);
  }

  protected onBarDoubleClick(bar: FlamegraphBar): void {
    this.zoomTo(bar.node.id);
  }

  protected barClasses(bar: FlamegraphBar): string {
    const failed =
      bar.node.status === 'failed'
        ? ' border-[var(--flow-error)] border-l-[var(--flow-error)]'
        : '';
    const running = bar.node.status === 'running' ? ' motion-safe:animate-pulse' : '';
    switch (bar.node.category) {
      case 'session':
        return `bg-muted/75 border-border/70 text-foreground${failed}`;
      case 'turn':
        return `bg-[color-mix(in_oklch,var(--flow-turn)_16%,transparent)] border-[color-mix(in_oklch,var(--flow-turn)_45%,transparent)] border-l-[3px] border-l-[var(--flow-turn)] text-foreground${failed}`;
      case 'model':
        return `bg-[color-mix(in_oklch,var(--flow-model)_20%,transparent)] border-[color-mix(in_oklch,var(--flow-model)_50%,transparent)] border-l-[3px] border-l-[var(--flow-model)] text-foreground${failed}${running}`;
      case 'tool':
        return `bg-[color-mix(in_oklch,var(--flow-tool)_20%,transparent)] border-[color-mix(in_oklch,var(--flow-tool)_50%,transparent)] border-l-[3px] border-l-[var(--flow-tool)] text-foreground${failed}${running}`;
      case 'subagent':
        return `bg-[color-mix(in_oklch,var(--flow-worker)_22%,transparent)] border-[color-mix(in_oklch,var(--flow-worker)_55%,transparent)] border-l-[3px] border-l-[var(--flow-worker)] text-foreground${failed}${running}`;
      case 'waiting':
        return `bg-[color-mix(in_oklch,var(--flow-waiting)_16%,transparent)] border-[color-mix(in_oklch,var(--flow-waiting)_55%,transparent)] border-l-[3px] border-l-[var(--flow-waiting)] text-foreground${failed}`;
    }
  }

  protected barBackgroundImage(category: FlamegraphCategory): string | null {
    if (category !== 'waiting') return null;
    return 'repeating-linear-gradient(-45deg, color-mix(in oklch, var(--attention) 22%, transparent) 0 6px, color-mix(in oklch, var(--attention) 6%, transparent) 6px 12px)';
  }

  protected barAriaLabel(bar: FlamegraphBar): string {
    return `${bar.node.label}, ${this.categoryLabel(bar.node.category)}, ${bar.valueLabel}`;
  }

  protected categoryLabel(category: FlamegraphCategory): string {
    switch (category) {
      case 'session':
        return $localize`Session`;
      case 'turn':
        return $localize`Turn`;
      case 'model':
        return $localize`Model`;
      case 'tool':
        return $localize`Tool`;
      case 'subagent':
        return $localize`Subagent`;
      case 'waiting':
        return $localize`Waiting on you`;
    }
  }

  protected formatDuration(ms: number): string {
    return formatFlamegraphDuration(ms);
  }

  protected formatTokens(tokens: number): string {
    return formatFlamegraphTokens(tokens);
  }
}
