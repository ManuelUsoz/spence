import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { HlmBadgeImports } from '@ui/badge';
import { HlmButtonImports } from '@ui/button';
import { HlmCardImports } from '@ui/card';
import { HlmCollapsibleImports } from '@ui/collapsible';
import { HlmSkeletonImports } from '@ui/skeleton';
import type {
  MetaReviewRecord,
  MetaReviewRiskLevel,
} from '../../../shared/pull-requests/meta-review';

export type MetaReviewLoadState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'running' }
  | { readonly status: 'failed'; readonly detail: string }
  | { readonly status: 'loaded'; readonly record: MetaReviewRecord; readonly stale?: boolean };

@Component({
  selector: 'app-pr-meta-review-summary',
  imports: [
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmCollapsibleImports,
    HlmSkeletonImports,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', 'data-testid': 'pr-meta-review-summary' },
  template: `
    <section hlmCard class="border-border/60 bg-card gap-0 py-0 shadow-none">
      <div
        hlmCollapsible
        [expanded]="expanded()"
        (expandedChange)="expanded.set($event)"
        class="w-full"
      >
        <div class="flex min-h-13 flex-wrap items-center justify-between gap-2 px-4 py-3">
          <button
            type="button"
            hlmCollapsibleTrigger
            class="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2"
            data-testid="pr-meta-review-toggle"
          >
            <span class="text-muted-foreground w-3 shrink-0 text-xs" aria-hidden="true">{{
              expanded() ? '▾' : '▸'
            }}</span>
            <span class="text-sm font-medium" i18n>Meta-review</span>
            @if (state(); as current) {
              @if (current.status === 'loaded') {
                <span
                  hlmBadge
                  [variant]="riskBadgeVariant(current.record.summary.riskLevel)"
                  class="text-[10px] capitalize"
                  data-testid="pr-meta-review-risk"
                >
                  {{ riskLabel(current.record.summary.riskLevel) }}
                </span>
                <span
                  hlmBadge
                  variant="outline"
                  class="font-mono text-[10px] font-normal"
                  data-testid="pr-meta-review-agent"
                >
                  {{ current.record.agentId }} · {{ current.record.model }}
                </span>
              }
            }
          </button>

          <div class="flex shrink-0 items-center gap-2">
            @if (state().status === 'loaded') {
              <button
                hlmBtn
                type="button"
                variant="ghost"
                size="sm"
                class="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
                data-testid="pr-meta-review-deep-session"
                (click)="deepReview.emit()"
                i18n
              >
                Deep review in Session
              </button>
            }
            @if (enabled() || state().status === 'running') {
              @let running = state().status === 'running';
              @let loaded = state().status === 'loaded';
              <button
                hlmBtn
                type="button"
                variant="outline"
                size="sm"
                class="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
                [disabled]="running"
                [attr.data-testid]="running ? 'pr-meta-review-running' : 'pr-meta-review-run'"
                (click)="runReview.emit()"
              >
                <span class="inline-grid">
                  <span
                    class="col-start-1 row-start-1"
                    [class.invisible]="!running"
                    [attr.aria-hidden]="!running ? 'true' : null"
                    i18n
                    >Analyzing…</span
                  >
                  <span
                    class="col-start-1 row-start-1"
                    [class.invisible]="running || !loaded"
                    [attr.aria-hidden]="running || !loaded ? 'true' : null"
                    i18n
                    >Re-run Meta-review</span
                  >
                  <span
                    class="col-start-1 row-start-1"
                    [class.invisible]="running || loaded"
                    [attr.aria-hidden]="running || loaded ? 'true' : null"
                    i18n
                    >Run Meta-review</span
                  >
                </span>
              </button>
            }
          </div>
        </div>

        <hlm-collapsible-content>
          <div class="border-border/60 border-t px-4 py-3 text-sm">
            @switch (state().status) {
              @case ('idle') {
                <div class="flex min-h-10 items-center">
                  @if (enabled()) {
                    <p class="text-muted-foreground text-xs" data-testid="pr-meta-review-idle" i18n>
                      Run a local, private AI Meta-review to summarize this Pull request, prioritize
                      files, and surface potential issues.
                    </p>
                  } @else {
                    <p
                      class="text-muted-foreground text-xs"
                      data-testid="pr-meta-review-disabled"
                      i18n
                    >
                      PR Meta-review is disabled in Settings.
                    </p>
                  }
                </div>
              }
              @case ('loading') {
                <div class="min-h-10 space-y-2" data-testid="pr-meta-review-loading">
                  <hlm-skeleton class="h-4 w-3/4" />
                  <hlm-skeleton class="h-4 w-1/2" />
                </div>
              }
              @case ('running') {
                <div class="min-h-10 space-y-2" data-testid="pr-meta-review-skeleton">
                  <hlm-skeleton class="h-4 w-5/6" />
                  <hlm-skeleton class="h-4 w-2/3" />
                </div>
              }
              @case ('failed') {
                @if (state(); as failedState) {
                  @if (failedState.status === 'failed') {
                    <div
                      class="flex flex-wrap items-center justify-between gap-2"
                      data-testid="pr-meta-review-error"
                    >
                      <p class="text-destructive text-xs">{{ failedState.detail }}</p>
                      <button
                        hlmBtn
                        type="button"
                        variant="outline"
                        size="sm"
                        class="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
                        data-testid="pr-meta-review-retry"
                        (click)="runReview.emit()"
                        i18n
                      >
                        Retry
                      </button>
                    </div>
                  }
                }
              }
              @case ('loaded') {
                @if (state(); as loadedState) {
                  @if (loadedState.status === 'loaded') {
                    <div class="space-y-3" data-testid="pr-meta-review-content">
                      @if (loadedState.stale) {
                        <div
                          class="border-border/60 bg-muted/40 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                          data-testid="pr-meta-review-stale-banner"
                        >
                          <span class="text-muted-foreground">
                            <span i18n>New commits since this review</span>
                            <span class="text-muted-foreground/70 mx-1">·</span>
                            <span class="font-mono text-xs">{{
                              loadedState.record.headSha.slice(0, 7)
                            }}</span>
                          </span>
                          @if (enabled()) {
                            <button
                              hlmBtn
                              type="button"
                              variant="outline"
                              size="sm"
                              class="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
                              data-testid="pr-meta-review-rerun"
                              (click)="runReview.emit()"
                              i18n
                            >
                              Re-review
                            </button>
                          }
                        </div>
                      }

                      @if (loadedState.record.summary.sinceLastReview; as sinceLast) {
                        <div
                          class="border-border/60 bg-muted/30 space-y-1 rounded-md border px-3 py-2 text-xs"
                          data-testid="pr-meta-review-since-last"
                        >
                          <h4 class="text-muted-foreground text-xs font-medium" i18n>
                            Since last review
                          </h4>
                          <p class="text-foreground leading-relaxed whitespace-pre-wrap">
                            {{ sinceLast }}
                          </p>
                        </div>
                      }

                      <p
                        class="text-foreground leading-relaxed whitespace-pre-wrap"
                        data-testid="pr-meta-review-overview"
                      >
                        {{ loadedState.record.summary.overview }}
                      </p>

                      @if (loadedState.record.summary.verificationChecklist.length > 0) {
                        <div class="space-y-1.5" data-testid="pr-meta-review-checklist">
                          <h4 class="text-muted-foreground text-xs font-medium" i18n>
                            Manual verification checklist
                          </h4>
                          <ul class="text-foreground list-disc space-y-1 pl-5 text-xs">
                            @for (
                              item of loadedState.record.summary.verificationChecklist;
                              track $index
                            ) {
                              <li>{{ item }}</li>
                            }
                          </ul>
                        </div>
                      }
                    </div>
                  }
                }
              }
            }
          </div>
        </hlm-collapsible-content>
      </div>
    </section>
  `,
})
export class PrMetaReviewSummary {
  readonly state = input.required<MetaReviewLoadState>();
  readonly enabled = input<boolean>(true);
  readonly runReview = output<void>();
  readonly deepReview = output<void>();

  protected readonly expanded = signal(true);

  protected riskBadgeVariant(
    level: MetaReviewRiskLevel,
  ): 'default' | 'secondary' | 'destructive' | 'outline' {
    switch (level) {
      case 'high':
        return 'destructive';
      case 'medium':
        return 'secondary';
      case 'low':
        return 'outline';
    }
  }

  protected riskLabel(level: MetaReviewRiskLevel): string {
    switch (level) {
      case 'low':
        return $localize`Low risk`;
      case 'medium':
        return $localize`Medium risk`;
      case 'high':
        return $localize`High risk`;
    }
  }
}
