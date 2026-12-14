import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  LOCALE_ID,
  signal,
  untracked,
} from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import { HlmTooltipImports } from '@ui/tooltip';
import type { AgentId } from '../../../shared/agents/agents.rpc';
import type { DeviceId } from '../../../shared/devices/devices.rpc';
import type { QuotaWindow } from '../../../shared/quota/quota.rpc';
import type {
  ContextUsage,
  ContextUsageReading,
  SessionUsageSummary,
} from '../../../shared/sessions/sessions.rpc';
import { formatCompactDuration, formatResetCountdown } from '../../core/quota-format';
import { QuotaState } from '../../core/quota-state';
import {
  formatCompactTokenCount,
  formatUsageCosts,
  formatUsageDuration,
} from '../../core/usage-format';
import { UsageState } from '../../core/usage-state';

const LOW_QUOTA_THRESHOLD = 15;
const TIGHT_CONTEXT_THRESHOLD = 75;
const QUOTA_CACHE_TTL_MS = 3 * 60_000;
const USAGE_QUOTA_REFRESH_COOLDOWN_MS = 15_000;
const HOVER_CLOSE_DELAY_MS = 120;

interface RingModel {
  readonly measured: boolean;
  readonly over: boolean;
  readonly tight: boolean;
  readonly percent: number | null;
  readonly barPercent: number;
  readonly primaryText: string;
  readonly secondaryText: string | null;
  readonly glyph: '?' | '…' | null;
  readonly ringOffset: number;
  readonly detail: string;
  readonly provenance: string;
  readonly freshness: string;
  readonly ariaLabel: string;
}

interface QuotaRow {
  readonly id: string;
  readonly label: string;
  readonly remainingText: string;
  readonly resetShort: string | null;
  readonly resetFull: string | null;
  readonly remainingPercent: number;
  readonly usedBarPercent: number;
  readonly tone: 'normal' | 'attention' | 'destructive';
}

type QuotaCue = 'attention' | 'destructive' | null;

const matchesModel = (window: QuotaWindow, modelId: string | null | undefined): boolean => {
  if (window.scope._tag === 'all') return true;
  if (modelId === null || modelId === undefined || modelId === '') return false;
  return window.scope.modelId.toLowerCase() === modelId.toLowerCase();
};

/**
 * Compact circular context-usage indicator beside the Composer. Hovering or focusing
 * reveals a three-meter popover (Context + Plan quota windows) and a one-line session
 * summary with an info tooltip for provenance/exact values; clicking opens the Usage page.
 */
@Component({
  selector: 'app-context-ring',
  imports: [HlmButtonImports, HlmTooltipImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative inline-flex',
    '(pointerenter)': 'onEnter()',
    '(pointerleave)': 'onLeave()',
    '(focusin)': 'onEnter()',
    '(focusout)': 'onFocusOut($event)',
  },
  template: `
    <button
      hlmBtn
      type="button"
      variant="ghost"
      size="icon"
      class="text-muted-foreground hover:text-foreground relative rounded-full transition-[transform,color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100"
      data-testid="context-ring"
      [attr.aria-label]="model().ariaLabel"
      [attr.aria-expanded]="open()"
      (pointerenter)="onEnter()"
      (focus)="onEnter()"
      (click)="openUsage()"
    >
      <svg viewBox="0 0 24 24" class="size-5 -rotate-90" aria-hidden="true">
        <circle
          data-testid="context-ring-track"
          cx="12"
          cy="12"
          r="9"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="text-muted-foreground/25"
          [attr.stroke-dasharray]="model().measured ? null : '2 3'"
        />
        @if (model().measured) {
          <circle
            data-testid="context-ring-arc"
            cx="12"
            cy="12"
            r="9"
            pathLength="100"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-dasharray="100"
            class="transition-[stroke-dashoffset,color] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none"
            [attr.stroke-dashoffset]="model().ringOffset"
            [class.text-destructive]="model().over || quotaCue() === 'destructive'"
            [class.text-[var(--attention)]]="
              !model().over &&
              quotaCue() !== 'destructive' &&
              (model().tight || quotaCue() === 'attention')
            "
            [class.text-foreground]="!model().over && !model().tight && quotaCue() === null"
          />
        }
      </svg>
      @if (model().glyph; as glyph) {
        <span
          class="text-muted-foreground pointer-events-none absolute text-[9px] leading-none"
          aria-hidden="true"
          >{{ glyph }}</span
        >
      }
      @if (quotaCue(); as cue) {
        <span
          data-testid="context-ring-quota-cue"
          class="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full"
          [class.bg-attention]="cue === 'attention'"
          [class.bg-destructive]="cue === 'destructive'"
          aria-hidden="true"
        ></span>
      }
    </button>

    @if (open()) {
      <div
        role="tooltip"
        data-testid="context-ring-popover"
        class="bg-popover text-popover-foreground border-border absolute right-0 bottom-full z-50 mb-2.5 w-[268px] max-w-[calc(100vw-2rem)] origin-bottom-right rounded-2xl border p-3.5 text-left font-sans shadow-xl transition-[opacity,transform] duration-150 ease-[var(--ease-out)] motion-reduce:transition-none starting:scale-95 starting:opacity-0"
      >
        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-1.5" data-testid="context-ring-context-meter">
            <div class="flex items-baseline justify-between gap-2 text-xs">
              <span class="text-popover-foreground font-medium" i18n>Context</span>
              <span class="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                <span
                  class="font-semibold"
                  [class.text-destructive]="model().over"
                  [class.text-[var(--attention)]]="!model().over && model().tight"
                  [class.text-popover-foreground]="!model().over && !model().tight"
                  >{{ model().primaryText }}</span
                >
                @if (model().secondaryText; as secondary) {
                  <span class="text-muted-foreground">{{ secondary }}</span>
                }
              </span>
            </div>
            <div class="bg-muted h-1.5 w-full overflow-hidden rounded-full">
              <div
                class="h-full rounded-full transition-[width,background-color] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none"
                [style.width.%]="model().barPercent"
                [class.bg-destructive]="model().over"
                [class.bg-[var(--attention)]]="!model().over && model().tight"
                [class.bg-foreground]="!model().over && !model().tight"
              ></div>
            </div>
          </div>

          @if (quotaRows().length > 0) {
            <div class="flex flex-col gap-3" data-testid="context-ring-quota">
              @for (row of quotaRows(); track row.id) {
                <div
                  class="flex flex-col gap-1.5"
                  data-testid="context-ring-quota-window"
                  [attr.title]="row.resetFull"
                >
                  <div class="flex items-baseline justify-between gap-2 text-xs">
                    <span class="text-popover-foreground truncate font-medium">{{
                      row.label
                    }}</span>
                    <span class="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                      <span
                        class="font-semibold"
                        [class.text-destructive]="row.tone === 'destructive'"
                        [class.text-[var(--attention)]]="row.tone === 'attention'"
                        [class.text-popover-foreground]="row.tone === 'normal'"
                        >{{ row.remainingText }}</span
                      >
                      @if (row.resetShort; as reset) {
                        <span class="text-muted-foreground">{{ reset }}</span>
                      }
                    </span>
                  </div>
                  <div class="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                    <div
                      class="h-full rounded-full transition-[width,background-color] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none"
                      [style.width.%]="row.usedBarPercent"
                      [class.bg-destructive]="row.tone === 'destructive'"
                      [class.bg-[var(--attention)]]="row.tone === 'attention'"
                      [class.bg-foreground]="row.tone === 'normal'"
                    ></div>
                  </div>
                </div>
              }
            </div>
          }
        </div>

        <div
          class="border-border/70 mt-3 flex items-center justify-between gap-2 border-t pt-2.5 text-[11px] text-muted-foreground tabular-nums"
          data-testid="context-ring-session-usage"
        >
          <span class="min-w-0 truncate" [title]="sessionSummaryLine() ?? model().provenance">
            @if (sessionSummaryLine(); as line) {
              {{ line }}
            } @else {
              {{ model().provenance }}
            }
          </span>
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground inline-flex size-4 shrink-0 items-center justify-center rounded-full transition-[color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100"
            data-testid="context-ring-info"
            aria-label="Context and session usage details"
            i18n-aria-label
            [hlmTooltip]="infoTip"
            position="top"
          >
            <svg
              aria-hidden="true"
              class="size-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4" />
              <path d="M12 8h.01" />
            </svg>
          </button>
        </div>

        <span
          aria-hidden="true"
          class="bg-popover border-border pointer-events-none absolute right-3.5 -bottom-1.5 size-2.5 rotate-45 border-r border-b"
        ></span>
      </div>
    }

    <ng-template #infoTip>
      <div class="space-y-0.5 text-left font-sans text-xs">
        <p class="tabular-nums">{{ model().detail }}</p>
        <p class="text-background/75">{{ model().provenance }}</p>
        <p class="text-background/75">{{ model().freshness }}</p>
        @if (workersLine(); as workers) {
          <p class="text-background/75 tabular-nums">{{ workers }}</p>
        }
      </div>
    </ng-template>
  `,
})
export class ContextRing {
  readonly usage = input<ContextUsage>({ _tag: 'unavailable' });
  readonly agentName = input.required<string>();
  readonly agentId = input<AgentId | null>(null);
  readonly modelId = input<string | null | undefined>(null);
  readonly deviceId = input<DeviceId | null>(null);
  readonly sessionUsage = input<SessionUsageSummary | null>(null);

  protected readonly open = signal(false);
  private closeTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly destroyRef = inject(DestroyRef);
  private readonly locale = inject(LOCALE_ID);
  private readonly quotaState = inject(QuotaState);
  private readonly usageState = inject(UsageState);
  private readonly exactFmt = new Intl.NumberFormat(this.locale);
  private readonly compactFmt = new Intl.NumberFormat(this.locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });

  private lastUsage: ContextUsage | undefined;
  private lastUsageRefreshAt = 0;

  constructor() {
    this.destroyRef.onDestroy(() => {
      clearTimeout(this.closeTimer);
    });

    effect(() => {
      const agent = this.agentId();
      const device = this.deviceId();
      const usage = this.usage();
      const usageChanged = this.lastUsage !== undefined && this.lastUsage !== usage;
      this.lastUsage = usage;
      if (agent === null) return;
      untracked(() => {
        if (this.quotaState.loadingFor(device)) return;
        const snapshot = this.quotaState.snapshotFor(device);
        const now = Date.now();
        const isMissing = snapshot === null && this.quotaState.errorFor(device) === null;
        const isStale = snapshot !== null && now - snapshot.fetchedAt >= QUOTA_CACHE_TTL_MS;
        const turnFinished =
          usageChanged &&
          (usage._tag === 'reported' || usage._tag === 'countOnly') &&
          now - this.lastUsageRefreshAt >= USAGE_QUOTA_REFRESH_COOLDOWN_MS;
        if (isMissing || isStale || turnFinished) {
          if (turnFinished) this.lastUsageRefreshAt = now;
          void this.quotaState.load(device);
        }
      });
    });
  }

  protected onEnter(): void {
    clearTimeout(this.closeTimer);
    this.open.set(true);
  }

  protected onLeave(): void {
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      this.open.set(false);
    }, HOVER_CLOSE_DELAY_MS);
  }

  protected onFocusOut(event: FocusEvent): void {
    const current = event.currentTarget;
    const related = event.relatedTarget;
    if (current instanceof HTMLElement && related instanceof Node && current.contains(related)) {
      return;
    }
    this.open.set(false);
  }

  protected readonly sessionSummaryLine = computed<string | null>(() => {
    const summary = this.sessionUsage();
    if (summary === null || summary.total.turns === 0) return null;
    const parts: string[] = [];
    const turns = summary.total.turns;
    parts.push(turns === 1 ? $localize`1 turn` : $localize`${turns} turns`);
    if (summary.total.durationMs > 0) {
      parts.push(formatUsageDuration(summary.total.durationMs));
    }
    if (summary.total.totalTokens > 0) {
      parts.push(formatCompactTokenCount(summary.total.totalTokens, this.locale));
    }
    const costs = formatUsageCosts(summary.total.costs, this.locale);
    if (costs !== null) parts.push(costs);
    return parts.join(' · ');
  });

  protected readonly workersLine = computed<string | null>(() => {
    const summary = this.sessionUsage();
    if (summary === null || summary.workerCount <= 0) return null;
    return summary.workerCount === 1
      ? $localize`Includes 1 Worker`
      : $localize`Includes ${summary.workerCount} Workers`;
  });

  protected readonly model = computed<RingModel>(() =>
    this.toRingModel(this.usage(), this.agentName()),
  );

  protected readonly quotaRows = computed<ReadonlyArray<QuotaRow>>(() => {
    const agent = this.agentId();
    if (agent === null) return [];
    const status = this.quotaState.agentStatusFor(agent, this.deviceId());
    if (status === undefined || status._tag !== 'available') return [];
    const activeModel = this.modelId();
    const nowMs = Date.now();
    return status.quota.windows
      .filter((w) => matchesModel(w, activeModel))
      .slice()
      .sort((a, b) => a.remainingPercent - b.remainingPercent)
      .map((w) => {
        const remaining = Math.max(0, Math.min(100, w.remainingPercent));
        const used = Math.max(0, Math.min(100, 100 - remaining));
        const usedBarPercent = used > 0 ? Math.max(2, used) : 0;
        const tone: QuotaRow['tone'] =
          remaining <= 0
            ? 'destructive'
            : remaining <= LOW_QUOTA_THRESHOLD
              ? 'attention'
              : 'normal';
        return {
          id: w.id,
          label: w.label,
          remainingText: $localize`:@@session.contextRing.quotaRemaining:${Math.round(remaining)}:percent:% left`,
          resetShort: this.formatShortReset(w, nowMs),
          resetFull: formatResetCountdown(w, nowMs),
          remainingPercent: remaining,
          usedBarPercent,
          tone,
        };
      });
  });

  protected readonly quotaCue = computed<QuotaCue>(() => {
    const tightest = this.quotaRows()[0];
    if (tightest === undefined) return null;
    if (tightest.remainingPercent <= 0) return 'destructive';
    if (tightest.remainingPercent <= LOW_QUOTA_THRESHOLD) return 'attention';
    return null;
  });

  protected openUsage(): void {
    this.open.set(false);
    this.usageState.openUsage(this.deviceId());
  }

  private formatShortReset(
    window: Pick<QuotaWindow, 'resetsAt' | 'resetLabel'>,
    nowMs: number,
  ): string | null {
    if (window.resetsAt !== undefined && window.resetsAt !== '') {
      const targetMs = Date.parse(window.resetsAt);
      if (!Number.isNaN(targetMs)) {
        const diffMs = Math.max(0, targetMs - nowMs);
        if (diffMs === 0) return $localize`:@@quota.now:now`;
        return formatCompactDuration(diffMs);
      }
    }
    if (window.resetLabel !== undefined && window.resetLabel !== '') {
      return window.resetLabel;
    }
    return null;
  }

  private formatExact(tokens: number): string {
    return this.exactFmt.format(tokens);
  }

  private formatCompact(tokens: number): string {
    if (tokens >= 1_000_000) return `${this.compactFmt.format(tokens / 1_000_000)}M`;
    if (tokens >= 1_000) return `${this.compactFmt.format(tokens / 1_000)}k`;
    return this.exactFmt.format(tokens);
  }

  private formatPercent(pct: number): string {
    if (pct >= 10 || pct === 0) {
      return `${Math.round(pct)}%`;
    }
    return `${this.compactFmt.format(pct)}%`;
  }

  private formatReadingDetail(reading: ContextUsageReading): string {
    const usedExact = this.formatExact(reading.used);
    if (reading.capacity !== undefined && reading.capacity > 0) {
      const capExact = this.formatExact(reading.capacity);
      return $localize`:@@session.contextRing.exactValues:Exact values: ${usedExact}:used: / ${capExact}:capacity: tokens.`;
    }
    return $localize`:@@session.contextRing.exactCount:Exact count: ${usedExact}:used: tokens. Capacity not reported.`;
  }

  /** Maps a `ContextUsage` reading and Agent name into ring geometry and localized copy. */
  private toRingModel(usage: ContextUsage, agent: string): RingModel {
    const provenance = $localize`:@@session.contextRing.provenance:Reported by ${agent}:agent:.`;
    const freshnessLatest = $localize`:@@session.contextRing.freshnessLatest:Latest report; not a live counter.`;
    const freshnessHistorical = $localize`:@@session.contextRing.freshnessHistorical:Historical reading; waiting for a new report.`;
    const noReportDetail = $localize`:@@session.contextRing.unavailableDetail:No report for this Agent context and Model.`;

    switch (usage._tag) {
      case 'unavailable':
        return {
          measured: false,
          over: false,
          tight: false,
          percent: null,
          barPercent: 0,
          primaryText: $localize`:@@session.contextRing.unavailableShort:Unavailable`,
          secondaryText: null,
          glyph: '?',
          ringOffset: 100,
          detail: noReportDetail,
          provenance,
          freshness: freshnessLatest,
          ariaLabel: $localize`:@@session.contextRing.unavailableAria:Context usage unavailable. Reported by ${agent}:agent:.`,
        };
      case 'reported': {
        const pct = (usage.used / usage.capacity) * 100;
        const over = pct > 100;
        const tight = pct >= TIGHT_CONTEXT_THRESHOLD;
        const clamped = Math.min(100, Math.max(0, pct));
        const barPercent = clamped > 0 ? Math.max(2, clamped) : 0;
        const ringOffset = over ? 0 : Math.round((100 - clamped) * 100) / 100;
        const usedCompact = this.formatCompact(usage.used);
        const capCompact = this.formatCompact(usage.capacity);
        const pctText = this.formatPercent(pct);
        return {
          measured: true,
          over,
          tight,
          percent: pct,
          barPercent,
          primaryText: pctText,
          secondaryText: `${usedCompact} / ${capCompact}`,
          glyph: null,
          ringOffset,
          detail: this.formatReadingDetail(usage),
          provenance,
          freshness: freshnessLatest,
          ariaLabel: $localize`:@@session.contextRing.reportedAria:Context usage: ${usedCompact}:used: / ${capCompact}:capacity: (${pctText}:percent:). Reported by ${agent}:agent:.`,
        };
      }
      case 'countOnly': {
        const usedCompact = this.formatCompact(usage.used);
        return {
          measured: false,
          over: false,
          tight: false,
          percent: null,
          barPercent: 0,
          primaryText: usedCompact,
          secondaryText: $localize`:@@session.contextRing.capacityUnknownShort:capacity unknown`,
          glyph: '?',
          ringOffset: 100,
          detail: this.formatReadingDetail(usage),
          provenance,
          freshness: freshnessLatest,
          ariaLabel: $localize`:@@session.contextRing.countOnlyAria:Context usage: ${usedCompact}:used:, capacity unknown. Reported by ${agent}:agent:.`,
        };
      }
      case 'historical': {
        const usedCompact = this.formatCompact(usage.used);
        if (usage.capacity !== undefined && usage.capacity > 0) {
          const pct = (usage.used / usage.capacity) * 100;
          const clamped = Math.min(100, Math.max(0, pct));
          const capCompact = this.formatCompact(usage.capacity);
          const pctText = this.formatPercent(pct);
          return {
            measured: false,
            over: false,
            tight: pct >= TIGHT_CONTEXT_THRESHOLD,
            percent: pct,
            barPercent: clamped > 0 ? Math.max(2, clamped) : 0,
            primaryText: pctText,
            secondaryText: `${usedCompact} / ${capCompact}`,
            glyph: '?',
            ringOffset: 100,
            detail: this.formatReadingDetail(usage),
            provenance,
            freshness: freshnessHistorical,
            ariaLabel: $localize`:@@session.contextRing.historicalWithCapAria:Historical context usage: ${usedCompact}:used: / ${capCompact}:capacity: (${pctText}:percent:). Reported by ${agent}:agent:.`,
          };
        }
        return {
          measured: false,
          over: false,
          tight: false,
          percent: null,
          barPercent: 0,
          primaryText: usedCompact,
          secondaryText: $localize`:@@session.contextRing.historicalShort:historical`,
          glyph: '?',
          ringOffset: 100,
          detail: this.formatReadingDetail(usage),
          provenance,
          freshness: freshnessHistorical,
          ariaLabel: $localize`:@@session.contextRing.historicalCountAria:Historical context usage: ${usedCompact}:used:, capacity unknown. Reported by ${agent}:agent:.`,
        };
      }
      case 'waiting':
        return {
          measured: false,
          over: false,
          tight: false,
          percent: null,
          barPercent: 0,
          primaryText: $localize`:@@session.contextRing.waitingShort:Awaiting…`,
          secondaryText: null,
          glyph: '…',
          ringOffset: 100,
          detail:
            usage.prior !== undefined ? this.formatReadingDetail(usage.prior) : noReportDetail,
          provenance,
          freshness: freshnessHistorical,
          ariaLabel: $localize`:@@session.contextRing.waitingAria:Awaiting context report. Reported by ${agent}:agent:.`,
        };
    }
  }
}
