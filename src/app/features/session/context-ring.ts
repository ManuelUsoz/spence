import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  LOCALE_ID,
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
import { formatResetCountdown } from '../../core/quota-format';
import { QuotaState } from '../../core/quota-state';
import { formatUsageDuration, formatUsageRollupTokensAndCost } from '../../core/usage-format';
import { UsageState } from '../../core/usage-state';

const LOW_QUOTA_THRESHOLD = 15;
const QUOTA_CACHE_TTL_MS = 3 * 60_000;
const USAGE_QUOTA_REFRESH_COOLDOWN_MS = 15_000;

interface RingModel {
  readonly measured: boolean;
  readonly over: boolean;
  readonly glyph: '?' | '…' | null;
  readonly ringOffset: number;
  readonly headline: string;
  readonly detail: string;
  readonly provenance: string;
  readonly freshness: string;
  readonly ariaLabel: string;
}

interface QuotaRow {
  readonly id: string;
  readonly label: string;
  readonly remainingText: string;
  readonly resetText: string | null;
  readonly remainingPercent: number;
}

type QuotaCue = 'attention' | 'destructive' | null;

const matchesModel = (window: QuotaWindow, modelId: string | null | undefined): boolean => {
  if (window.scope._tag === 'all') return true;
  if (modelId === null || modelId === undefined || modelId === '') return false;
  return window.scope.modelId.toLowerCase() === modelId.toLowerCase();
};

/**
 * Compact circular context-usage indicator beside the Composer, revealing exact
 * Agent-reported token figures, provenance, freshness, and relevant Subscription
 * Quota windows on hover or focus, and opening the Usage page on click.
 */
@Component({
  selector: 'app-context-ring',
  imports: [HlmButtonImports, HlmTooltipImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #tip>
      <div class="space-y-1 text-left font-sans text-xs">
        <p class="font-medium tabular-nums">{{ model().headline }}</p>
        <p class="text-background/75 tabular-nums">{{ model().detail }}</p>
        <p class="text-background/75">{{ model().provenance }}</p>
        <p class="text-background/75">{{ model().freshness }}</p>
        @if (sessionUsageSummaryText(); as summary) {
          <div
            class="border-background/15 mt-1.5 space-y-0.5 border-t pt-1.5"
            data-testid="context-ring-session-usage"
          >
            <p class="font-medium" i18n>Session usage</p>
            <p class="text-background/85 tabular-nums">{{ summary.headline }}</p>
            @if (summary.tokensAndCost; as detail) {
              <p class="text-background/75 tabular-nums">{{ detail }}</p>
            }
            @if (summary.workersLine; as workers) {
              <p class="text-background/70 tabular-nums">{{ workers }}</p>
            }
          </div>
        }
        @if (quotaRows().length > 0) {
          <div
            class="border-background/15 mt-1.5 space-y-1 border-t pt-1.5"
            data-testid="context-ring-quota"
          >
            <p class="font-medium" i18n="@@session.contextRing.quotaHeading">Quota</p>
            @for (row of quotaRows(); track row.id) {
              <div
                class="flex items-baseline justify-between gap-3"
                data-testid="context-ring-quota-window"
              >
                <span class="text-background/85 truncate">{{ row.label }}</span>
                <span class="shrink-0 tabular-nums">
                  <span class="font-medium">{{ row.remainingText }}</span>
                  @if (row.resetText; as reset) {
                    <span class="text-background/70"> · {{ reset }}</span>
                  }
                </span>
              </div>
            }
          </div>
        }
      </div>
    </ng-template>
    <button
      hlmBtn
      type="button"
      variant="ghost"
      size="icon"
      class="text-muted-foreground hover:text-foreground relative"
      data-testid="context-ring"
      [attr.aria-label]="model().ariaLabel"
      [hlmTooltip]="tip"
      position="top"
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
            [attr.stroke-dashoffset]="model().ringOffset"
            [class.text-destructive]="model().over"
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
  `,
})
export class ContextRing {
  readonly usage = input<ContextUsage>({ _tag: 'unavailable' });
  readonly agentName = input.required<string>();
  readonly agentId = input<AgentId | null>(null);
  readonly modelId = input<string | null | undefined>(null);
  readonly deviceId = input<DeviceId | null>(null);
  readonly sessionUsage = input<SessionUsageSummary | null>(null);

  protected readonly sessionUsageSummaryText = computed(() => {
    const summary = this.sessionUsage();
    if (summary === null || summary.total.turns === 0) return null;
    const turns = summary.total.turns;
    const turnsLabel = turns === 1 ? $localize`1 turn` : $localize`${turns} turns`;
    const duration =
      summary.total.durationMs > 0 ? ` · ${formatUsageDuration(summary.total.durationMs)}` : '';
    const tokensAndCost = formatUsageRollupTokensAndCost(summary.total, this.locale);
    const workersLine =
      summary.workerCount > 0
        ? summary.workerCount === 1
          ? $localize`Includes 1 Worker`
          : $localize`Includes ${summary.workerCount} Workers`
        : null;
    return {
      headline: `${turnsLabel}${duration}`,
      tokensAndCost,
      workersLine,
    };
  });

  private readonly locale = inject(LOCALE_ID);
  private readonly quotaState = inject(QuotaState);
  private readonly usageState = inject(UsageState);
  private readonly exactFmt = new Intl.NumberFormat(this.locale);
  private readonly decimalFmt = new Intl.NumberFormat(this.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  private lastUsage: ContextUsage | undefined;
  private lastUsageRefreshAt = 0;

  constructor() {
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
      .map((w) => ({
        id: w.id,
        label: w.label,
        remainingText: $localize`:@@session.contextRing.quotaRemaining:${Math.round(w.remainingPercent)}:percent:% left`,
        resetText: formatResetCountdown(w, nowMs),
        remainingPercent: w.remainingPercent,
      }));
  });

  protected readonly quotaCue = computed<QuotaCue>(() => {
    const tightest = this.quotaRows()[0];
    if (tightest === undefined) return null;
    if (tightest.remainingPercent <= 0) return 'destructive';
    if (tightest.remainingPercent <= LOW_QUOTA_THRESHOLD) return 'attention';
    return null;
  });

  protected openUsage(): void {
    this.usageState.openUsage(this.deviceId());
  }

  private formatExact(tokens: number): string {
    return this.exactFmt.format(tokens);
  }

  private formatCompact(tokens: number): string {
    if (tokens >= 1_000_000) return `${this.decimalFmt.format(tokens / 1_000_000)}M`;
    if (tokens >= 1_000) return `${this.decimalFmt.format(tokens / 1_000)}k`;
    return this.exactFmt.format(tokens);
  }

  private formatPercent(pct: number): string {
    return `${this.decimalFmt.format(pct)}%`;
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
          glyph: '?',
          ringOffset: 100,
          headline: $localize`:@@session.contextRing.unavailableHeadline:Context usage unavailable`,
          detail: noReportDetail,
          provenance,
          freshness: freshnessLatest,
          ariaLabel: $localize`:@@session.contextRing.unavailableAria:Context usage unavailable. Reported by ${agent}:agent:.`,
        };
      case 'reported': {
        const pct = (usage.used / usage.capacity) * 100;
        const over = pct > 100;
        const clamped = Math.min(100, Math.max(0, pct));
        // Round to two decimal places to keep SVG dashoffset predictable in DOM/tests.
        const ringOffset = over ? 0 : Math.round((100 - clamped) * 100) / 100;
        const usedCompact = this.formatCompact(usage.used);
        const capCompact = this.formatCompact(usage.capacity);
        const pctText = this.formatPercent(pct);
        return {
          measured: true,
          over,
          glyph: null,
          ringOffset,
          headline: $localize`:@@session.contextRing.reportedHeadline:${usedCompact}:used: / ${capCompact}:capacity: · ${pctText}:percent:`,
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
          glyph: '?',
          ringOffset: 100,
          headline: $localize`:@@session.contextRing.countOnlyHeadline:${usedCompact}:used: · capacity unknown`,
          detail: this.formatReadingDetail(usage),
          provenance,
          freshness: freshnessLatest,
          ariaLabel: $localize`:@@session.contextRing.countOnlyAria:Context usage: ${usedCompact}:used:, capacity unknown. Reported by ${agent}:agent:.`,
        };
      }
      case 'historical': {
        const usedCompact = this.formatCompact(usage.used);
        if (usage.capacity !== undefined && usage.capacity > 0) {
          const capCompact = this.formatCompact(usage.capacity);
          const pctText = this.formatPercent((usage.used / usage.capacity) * 100);
          return {
            measured: false,
            over: false,
            glyph: '?',
            ringOffset: 100,
            headline: $localize`:@@session.contextRing.historicalWithCapHeadline:Historical · ${usedCompact}:used: / ${capCompact}:capacity: · ${pctText}:percent:`,
            detail: this.formatReadingDetail(usage),
            provenance,
            freshness: freshnessHistorical,
            ariaLabel: $localize`:@@session.contextRing.historicalWithCapAria:Historical context usage: ${usedCompact}:used: / ${capCompact}:capacity: (${pctText}:percent:). Reported by ${agent}:agent:.`,
          };
        }
        return {
          measured: false,
          over: false,
          glyph: '?',
          ringOffset: 100,
          headline: $localize`:@@session.contextRing.historicalCountHeadline:Historical · ${usedCompact}:used: · capacity unknown`,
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
          glyph: '…',
          ringOffset: 100,
          headline: $localize`:@@session.contextRing.waitingHeadline:Awaiting context report`,
          detail:
            usage.prior !== undefined ? this.formatReadingDetail(usage.prior) : noReportDetail,
          provenance,
          freshness: freshnessHistorical,
          ariaLabel: $localize`:@@session.contextRing.waitingAria:Awaiting context report. Reported by ${agent}:agent:.`,
        };
    }
  }
}
