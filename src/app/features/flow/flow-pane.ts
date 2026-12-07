import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import { FlowContextHairline, FlowTimeline, FlowTimelineSkeleton } from '@ui/flow-timeline';
import { Effect, Schedule, Stream } from 'effect';
import type { ContextUsage, SessionId } from '../../../shared/sessions/sessions.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { FlowPaneState } from '../../core/flow-pane';
import {
  applySessionFlowEvent,
  emptySessionFlow,
  toTimelinePills,
  type SessionFlowState,
} from './session-flow-model';

const RESUBSCRIBE_AFTER = '500 millis';
const SKELETON_DELAY_MS = 150;

const formatTokens = (count: number): string => {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`;
  return String(count);
};

const describeContextUsage = (
  usage: ContextUsage | null,
): { readonly label: string; readonly ratio: number | null } => {
  if (usage === null || usage._tag === 'unavailable') {
    return { label: $localize`Context unavailable`, ratio: null };
  }
  switch (usage._tag) {
    case 'reported': {
      const pct = usage.capacity > 0 ? Math.round((usage.used / usage.capacity) * 100) : 0;
      return {
        label: `${formatTokens(usage.used)} / ${formatTokens(usage.capacity)} (${pct}%)`,
        ratio: usage.capacity > 0 ? usage.used / usage.capacity : null,
      };
    }
    case 'countOnly':
      return { label: `${formatTokens(usage.used)} tokens`, ratio: null };
    case 'historical': {
      if (usage.capacity !== undefined && usage.capacity > 0) {
        const pct = Math.round((usage.used / usage.capacity) * 100);
        return {
          label: `${formatTokens(usage.used)} / ${formatTokens(usage.capacity)} (${pct}%)`,
          ratio: usage.used / usage.capacity,
        };
      }
      return { label: `${formatTokens(usage.used)} tokens`, ratio: null };
    }
    case 'waiting':
      return { label: $localize`Measuring context…`, ratio: null };
  }
};

/**
 * Right-hand **Flow** side pane displaying **Session flow** derived purely from `Session.events`.
 */
@Component({
  selector: 'app-flow-pane',
  imports: [FlowTimeline, FlowContextHairline, FlowTimelineSkeleton, HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  template: `
    <header
      class="border-border/60 flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3"
      data-testid="flow-pane-header"
    >
      <div class="flex min-w-0 items-center gap-1.5">
        <span class="text-xs font-medium" i18n>Flow</span>
        <span class="text-muted-foreground text-xs" aria-hidden="true">·</span>
        <span class="text-muted-foreground truncate text-xs" i18n>Session</span>
      </div>
      <div class="flex items-center gap-1">
        @if (canSwitchToBrowser()) {
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="sm"
            class="text-muted-foreground h-6 px-2 text-xs font-normal"
            data-testid="flow-switch-browser"
            (click)="switchToBrowser()"
            i18n
          >
            Browser
          </button>
        }
        <button
          hlmBtn
          type="button"
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground size-6"
          aria-label="Close Flow"
          i18n-aria-label
          data-testid="flow-pane-close"
          (click)="close()"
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
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
    </header>

    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      @if (!state().hasSnapshot) {
        @if (showSkeleton()) {
          <app-flow-timeline-skeleton />
        }
      } @else if (pills().length === 0) {
        <div
          class="text-muted-foreground flex flex-1 flex-col items-center justify-center px-6 text-center text-xs"
          data-testid="flow-empty-state"
        >
          <p class="text-foreground/80 font-medium" i18n>No Turns yet</p>
          <p class="mt-1 max-w-56" i18n>
            Send a message to see this Session’s timeline appear here.
          </p>
        </div>
      } @else {
        <app-flow-timeline
          [pills]="pills()"
          [dividers]="state().dividers"
          [nowMs]="nowMs()"
          [live]="isRunning()"
        />
      }
    </div>

    <footer
      class="border-border/60 flex shrink-0 flex-col gap-1.5 border-t px-3 py-2"
      data-testid="flow-context-strip"
    >
      <div class="flex items-center justify-between gap-2 text-[11px]">
        <span class="text-muted-foreground" i18n>Context</span>
        <span class="text-foreground/80 font-mono text-[10px] tabular-nums">
          {{ contextSummary().label }}
        </span>
      </div>
      <app-flow-context-hairline [usedRatio]="contextSummary().ratio" />
    </footer>
  `,
})
export class FlowPane {
  private readonly runtime = inject(EffectRuntime);
  private readonly flowPane = inject(FlowPaneState);

  readonly sessionId = input.required<SessionId>();
  readonly canSwitchToBrowser = input<boolean>(true);

  protected readonly state = signal<SessionFlowState>(emptySessionFlow);
  protected readonly showSkeleton = signal(false);
  protected readonly nowMs = signal(Date.now());

  protected readonly pills = computed(() => toTimelinePills(this.state().turns));
  protected readonly isRunning = computed(() =>
    this.state().turns.some((turn) => turn.endedAt === null),
  );
  protected readonly contextSummary = computed(() =>
    describeContextUsage(this.state().contextUsage),
  );

  constructor() {
    effect((onCleanup) => {
      const sid = this.sessionId();
      this.state.set(emptySessionFlow);
      this.showSkeleton.set(false);
      this.nowMs.set(Date.now());

      const skeletonTimer = setTimeout(() => {
        if (!this.state().hasSnapshot) {
          this.showSkeleton.set(true);
        }
      }, SKELETON_DELAY_MS);

      const aborts = new AbortController();
      const streamProgram = Effect.gen(function* () {
        const api = yield* DesktopApi;
        return api['Session.events']({ sessionId: sid, afterSeq: 0 });
      }).pipe(
        Effect.flatMap((stream) =>
          stream.pipe(
            Stream.runForEach((item) =>
              Effect.sync(() => {
                this.state.update((prev) => applySessionFlowEvent(prev, item));
                this.nowMs.set(Date.now());
              }),
            ),
          ),
        ),
        Effect.retry(Schedule.spaced(RESUBSCRIBE_AFTER)),
      );

      void this.runtime.run(streamProgram, { signal: aborts.signal });

      onCleanup(() => {
        clearTimeout(skeletonTimer);
        aborts.abort();
      });
    });
  }

  protected close(): void {
    this.flowPane.close(this.sessionId());
  }

  protected switchToBrowser(): void {
    this.flowPane.switchToBrowser(this.sessionId());
  }
}
