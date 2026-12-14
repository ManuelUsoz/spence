import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { RewindCheckpointSummary } from '../../../shared/sessions/rewind.rpc';
import type {
  ContextCleared,
  MessageId,
  SessionId,
  TurnId,
  TurnOutcome,
} from '../../../shared/sessions/sessions.rpc';
import { isHiddenWorkerMessage, type Thread, type ThreadMessage } from './thread';

export type ThreadOutlineTarget =
  | { readonly kind: 'message'; readonly messageId: MessageId }
  | { readonly kind: 'divider'; readonly beforeIndex: number };

export type ThreadOutlineEntry =
  | {
      readonly kind: 'turn';
      readonly key: string;
      readonly turnId: TurnId;
      readonly messageId: MessageId;
      readonly turnNumber: number;
      readonly label: string;
      readonly hasCheckpoint: boolean;
      readonly running: boolean;
      readonly outcome?: TurnOutcome;
      readonly target: ThreadOutlineTarget;
    }
  | {
      readonly kind: 'divider';
      readonly key: string;
      readonly beforeIndex: number;
      readonly reason: ContextCleared['reason'];
      readonly target: ThreadOutlineTarget;
    }
  | {
      readonly kind: 'compaction';
      readonly key: string;
      readonly anchorMessageId: MessageId | null;
      readonly target: ThreadOutlineTarget | null;
    };

const MAX_LABEL_LENGTH = 72;

const summarizeUserMessage = (message: ThreadMessage): string => {
  const firstLine = message.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '');
  if (firstLine !== undefined) {
    return firstLine.length > MAX_LABEL_LENGTH
      ? `${firstLine.slice(0, MAX_LABEL_LENGTH - 1)}…`
      : firstLine;
  }
  if (message.pullRequests.length > 0) return $localize`Pull request`;
  if (message.issues.length > 0) return $localize`Issue`;
  if (message.images.length > 0) return $localize`Image`;
  if (message.quotes.length > 0) return $localize`Quote`;
  return $localize`Message`;
};

/** Builds the ordered outline of Turns, Clear/Lost dividers, and Compaction marks for a Thread. */
export const buildThreadOutline = (
  thread: Thread,
  checkpointByTurn: ReadonlyMap<TurnId, RewindCheckpointSummary>,
  parentSessionId?: SessionId,
): ReadonlyArray<ThreadOutlineEntry> => {
  const entries: Array<ThreadOutlineEntry> = [];
  const dividersByIndex = new Map<number, Array<ContextCleared['reason']>>();
  for (const divider of thread.dividers) {
    const list = dividersByIndex.get(divider.beforeIndex) ?? [];
    list.push(divider.reason);
    dividersByIndex.set(divider.beforeIndex, list);
  }

  const compactionsAfter = new Map<MessageId | null, Array<string>>();
  for (const aside of thread.asides) {
    if (aside.item._tag !== 'Compaction') continue;
    const list = compactionsAfter.get(aside.afterMessage) ?? [];
    list.push(aside.key);
    compactionsAfter.set(aside.afterMessage, list);
  }

  let turnNumber = 0;
  for (let index = 0; index < thread.messages.length; index++) {
    const reasons = dividersByIndex.get(index);
    if (reasons !== undefined) {
      for (let d = 0; d < reasons.length; d++) {
        const reason = reasons[d];
        if (reason === undefined) continue;
        entries.push({
          kind: 'divider',
          key: `divider:${index}:${d}`,
          beforeIndex: index,
          reason,
          target: { kind: 'divider', beforeIndex: index },
        });
      }
    }

    const message = thread.messages[index];
    if (message === undefined) continue;

    if (message.role === 'user' && !isHiddenWorkerMessage(message.from, parentSessionId)) {
      turnNumber += 1;
      const outcome = thread.outcomes.get(message.turnId);
      entries.push({
        kind: 'turn',
        key: `turn:${message.id}`,
        turnId: message.turnId,
        messageId: message.id,
        turnNumber,
        label: summarizeUserMessage(message),
        hasCheckpoint: checkpointByTurn.has(message.turnId),
        running: thread.running === message.turnId,
        ...(outcome === undefined ? {} : { outcome }),
        target: { kind: 'message', messageId: message.id },
      });
    }

    const compactions = compactionsAfter.get(message.id);
    if (compactions !== undefined) {
      for (const key of compactions) {
        entries.push({
          kind: 'compaction',
          key: `compaction:${key}`,
          anchorMessageId: message.id,
          target: { kind: 'message', messageId: message.id },
        });
      }
    }
  }

  const trailingDividers = dividersByIndex.get(thread.messages.length);
  if (trailingDividers !== undefined) {
    for (let d = 0; d < trailingDividers.length; d++) {
      const reason = trailingDividers[d];
      if (reason === undefined) continue;
      entries.push({
        kind: 'divider',
        key: `divider:${thread.messages.length}:${d}`,
        beforeIndex: thread.messages.length,
        reason,
        target: { kind: 'divider', beforeIndex: thread.messages.length },
      });
    }
  }

  return entries;
};

/**
 * Quiet vertical Turn-dot rail on the right edge of a multi-Turn Thread.
 * Stays hidden on 0–1 Turn Threads; hovering or focusing expands the Turn list with ellipsis and max bounds.
 */
@Component({
  selector: 'app-thread-outline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .outline-panel {
      transform-origin: right center;
      transition:
        opacity 150ms var(--ease-out),
        transform 150ms var(--ease-out);
      @starting-style {
        opacity: 0;
        transform: translateX(4px) scale(0.97);
      }
    }

    @media (hover: hover) and (pointer: fine) {
      .outline-dot-btn:hover .outline-dot {
        transform: scale(1.25);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .outline-panel {
        transition: opacity 120ms ease;
        @starting-style {
          opacity: 0;
          transform: none;
        }
      }
      .outline-dot-btn:hover .outline-dot {
        transform: none;
      }
    }
  `,
  host: {
    class:
      'pointer-events-none absolute top-1/2 right-3 z-20 flex -translate-y-1/2 flex-col items-end',
    '(document:keydown.escape)': 'onEscape()',
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
  },
  template: `
    @if (visible()) {
      <div
        class="pointer-events-auto relative flex items-center"
        data-testid="thread-outline"
        (mouseenter)="onMouseEnter()"
        (mouseleave)="onMouseLeave()"
        (focusin)="onFocusIn()"
        (focusout)="onFocusOut($event)"
      >
        @if (open()) {
          <div class="absolute top-1/2 right-full -translate-y-1/2 pr-2">
            <nav
              class="outline-panel bg-popover/95 border-border text-popover-foreground flex max-h-[min(60vh,320px)] w-64 max-w-[min(18rem,calc(100vw-4rem))] flex-col overflow-hidden rounded-xl border shadow-md backdrop-blur-md"
              aria-label="Thread outline"
              i18n-aria-label
              data-testid="thread-outline-panel"
            >
              <div class="flex flex-col gap-0.5 overflow-y-auto p-1.5">
                @for (entry of entries(); track entry.key) {
                  @switch (entry.kind) {
                    @case ('turn') {
                      @let isActive = isActiveTurn(entry);
                      <button
                        type="button"
                        class="hover:bg-muted/80 focus-visible:ring-ring flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 outline-none focus-visible:ring-2"
                        [class.bg-muted/80]="isActive"
                        [class.text-foreground]="isActive"
                        [class.font-medium]="isActive"
                        [class.text-muted-foreground]="!isActive"
                        [attr.aria-current]="isActive ? 'true' : null"
                        data-testid="thread-outline-item"
                        [attr.data-outline-turn]="entry.turnId"
                        (click)="selectAndClose(entry.target)"
                      >
                        <span
                          class="min-w-4 shrink-0 text-right text-[11px] tabular-nums opacity-70"
                          >{{ entry.turnNumber }}</span
                        >
                        <span class="min-w-0 flex-1 truncate">{{ entry.label }}</span>
                        @if (entry.running) {
                          <span
                            class="bg-primary size-1.5 shrink-0 rounded-full"
                            title="Running"
                            i18n-title
                          ></span>
                        } @else if (entry.outcome?._tag === 'failed') {
                          <span
                            class="bg-destructive size-1.5 shrink-0 rounded-full"
                            title="Failed"
                            i18n-title
                          ></span>
                        } @else if (entry.hasCheckpoint) {
                          <span
                            class="bg-muted-foreground/60 size-1.5 shrink-0 rounded-full"
                            data-testid="thread-outline-checkpoint"
                            title="Rewind checkpoint"
                            i18n-title
                          ></span>
                        }
                      </button>
                    }
                    @case ('divider') {
                      <button
                        type="button"
                        class="text-muted-foreground hover:bg-muted/60 focus-visible:ring-ring flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] transition-colors duration-150 outline-none focus-visible:ring-2"
                        data-testid="thread-outline-divider"
                        (click)="selectAndClose(entry.target)"
                      >
                        <span class="bg-border h-px flex-1"></span>
                        @switch (entry.reason) {
                          @case ('cleared') {
                            <span i18n>Context cleared</span>
                          }
                          @case ('lost') {
                            <span i18n>Context lost</span>
                          }
                        }
                        <span class="bg-border h-px flex-1"></span>
                      </button>
                    }
                    @case ('compaction') {
                      <button
                        type="button"
                        class="text-muted-foreground hover:bg-muted/60 focus-visible:ring-ring flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] transition-colors duration-150 outline-none focus-visible:ring-2"
                        data-testid="thread-outline-compaction"
                        [disabled]="entry.target === null"
                        (click)="entry.target !== null && selectAndClose(entry.target)"
                      >
                        <span class="bg-border h-px flex-1"></span>
                        <span i18n>Compacted</span>
                        <span class="bg-border h-px flex-1"></span>
                      </button>
                    }
                  }
                }
              </div>
            </nav>
          </div>
        }

        <div
          class="flex flex-col items-center gap-2 rounded-full px-1.5 py-2"
          data-testid="thread-outline-rail"
          role="navigation"
          aria-label="Thread outline"
          i18n-aria-label
        >
          @for (entry of railEntries(); track entry.key) {
            @switch (entry.kind) {
              @case ('turn') {
                @let isActive = isRailEntryActive(entry);
                <button
                  type="button"
                  class="outline-dot-btn group/dot focus-visible:ring-ring flex size-3 items-center justify-center rounded-full transition-transform duration-150 ease-[var(--ease-out)] active:scale-90 motion-reduce:transition-none motion-reduce:active:scale-100 outline-none focus-visible:ring-2"
                  data-testid="thread-outline-dot"
                  [attr.data-outline-turn]="entry.turnId"
                  [attr.data-active]="isActive ? 'true' : null"
                  [attr.aria-current]="isActive ? 'true' : null"
                  [attr.aria-label]="entry.label"
                  (click)="selectAndClose(entry.target)"
                >
                  <span
                    class="outline-dot block size-2 shrink-0 rounded-full transition-[background-color,transform] duration-150 ease-[var(--ease-out)] motion-reduce:transition-none"
                    [class.scale-110]="isActive"
                    [class.bg-primary]="entry.running"
                    [class.bg-destructive]="!entry.running && entry.outcome?._tag === 'failed'"
                    [class.bg-foreground/85]="
                      isActive && !entry.running && entry.outcome?._tag !== 'failed'
                    "
                    [class.bg-muted-foreground/35]="
                      !isActive && !entry.running && entry.outcome?._tag !== 'failed'
                    "
                    [class.group-hover/dot:bg-muted-foreground/70]="
                      !isActive && !entry.running && entry.outcome?._tag !== 'failed'
                    "
                  ></span>
                </button>
              }
              @case ('divider') {
                <span class="bg-border block h-px w-2 shrink-0" aria-hidden="true"></span>
              }
              @case ('compaction') {
                <span
                  class="bg-muted-foreground/40 block h-px w-2 shrink-0"
                  aria-hidden="true"
                ></span>
              }
            }
          }
        </div>
      </div>
    }
  `,
})
export class ThreadOutlineComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  readonly entries = input.required<ReadonlyArray<ThreadOutlineEntry>>();
  readonly activeMessageId = input<MessageId | null>(null);
  readonly jump = output<ThreadOutlineTarget>();

  protected readonly open = signal(false);
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.clearCloseTimer();
    });
  }

  protected readonly turnCount = computed(
    () => this.entries().filter((entry) => entry.kind === 'turn').length,
  );
  protected readonly visible = computed(() => this.turnCount() >= 2);
  protected readonly effectiveActiveMessageId = computed((): MessageId | null => {
    const explicit = this.activeMessageId();
    if (explicit !== null) return explicit;
    const all = this.entries();
    for (let i = all.length - 1; i >= 0; i--) {
      const entry = all[i];
      if (entry?.kind === 'turn') return entry.messageId;
    }
    return null;
  });

  /** Caps the dot rail to 20 evenly-spaced marks so 100-turn Threads stay compact. */
  protected readonly railEntries = computed(() => {
    const all = this.entries();
    const maxTicks = 20;
    if (all.length <= maxTicks) return all;
    const sampled: Array<ThreadOutlineEntry> = [];
    for (let i = 0; i < maxTicks; i++) {
      const idx = Math.round((i * (all.length - 1)) / (maxTicks - 1));
      const item = all[idx];
      if (item !== undefined) sampled.push(item);
    }
    return sampled;
  });

  private readonly activeRailKey = computed((): string | null => {
    const activeId = this.effectiveActiveMessageId();
    if (activeId === null) return null;
    const rail = this.railEntries();
    const direct = rail.find((entry) => entry.kind === 'turn' && entry.messageId === activeId);
    if (direct !== undefined) return direct.key;
    const all = this.entries();
    const activeIdx = all.findIndex(
      (entry) => entry.kind === 'turn' && entry.messageId === activeId,
    );
    if (activeIdx < 0) return null;
    let bestKey: string | null = null;
    let bestDist = Infinity;
    for (const entry of rail) {
      if (entry.kind !== 'turn') continue;
      const idx = all.indexOf(entry);
      const dist = Math.abs(idx - activeIdx);
      if (dist < bestDist) {
        bestDist = dist;
        bestKey = entry.key;
      }
    }
    return bestKey;
  });

  protected isActiveTurn(entry: Extract<ThreadOutlineEntry, { kind: 'turn' }>): boolean {
    return this.effectiveActiveMessageId() === entry.messageId;
  }

  protected isRailEntryActive(entry: Extract<ThreadOutlineEntry, { kind: 'turn' }>): boolean {
    return this.activeRailKey() === entry.key;
  }

  protected selectAndClose(target: ThreadOutlineTarget): void {
    this.clearCloseTimer();
    this.open.set(false);
    this.jump.emit(target);
  }

  protected onMouseEnter(): void {
    this.clearCloseTimer();
    this.openPanel();
  }

  protected onMouseLeave(): void {
    this.clearCloseTimer();
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      this.open.set(false);
    }, 120);
  }

  protected onFocusIn(): void {
    this.clearCloseTimer();
    this.openPanel();
  }

  private openPanel(): void {
    const wasOpen = this.open();
    this.open.set(true);
    if (!wasOpen) {
      queueMicrotask(() => {
        const active = this.host.nativeElement.querySelector<HTMLElement>(
          '[data-testid="thread-outline-panel"] [aria-current="true"]',
        );
        active?.scrollIntoView?.({ block: 'nearest' });
      });
    }
  }

  protected onFocusOut(event: FocusEvent): void {
    const related = event.relatedTarget;
    if (related instanceof Node && this.host.nativeElement.contains(related)) return;
    this.clearCloseTimer();
    this.open.set(false);
  }

  protected onEscape(): void {
    this.clearCloseTimer();
    if (this.open()) this.open.set(false);
  }

  protected onDocumentPointerDown(event: Event): void {
    if (!this.open()) return;
    const target = event.target;
    if (target instanceof Node && !this.host.nativeElement.contains(target)) {
      this.clearCloseTimer();
      this.open.set(false);
    }
  }

  private clearCloseTimer(): void {
    if (this.closeTimer !== null) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
  }
}
