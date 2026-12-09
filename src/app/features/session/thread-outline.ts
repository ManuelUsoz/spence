import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { HlmButton } from '@ui/button';
import type { RewindCheckpointSummary } from '../../../shared/sessions/rewind.rpc';
import type {
  ContextCleared,
  MessageId,
  TurnId,
  TurnOutcome,
} from '../../../shared/sessions/sessions.rpc';
import type { Thread, ThreadMessage } from './thread';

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

    if (message.role === 'user') {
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
 * Quiet, collapsible Turn jump rail on the edge of a long Thread.
 * Stays hidden on 0–1 Turn Threads; collapses to a minimal vertical tick rail when closed.
 */
@Component({
  selector: 'app-thread-outline',
  imports: [HlmButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .outline-panel {
      transform-origin: top right;
      transition:
        opacity 160ms cubic-bezier(0.23, 1, 0.32, 1),
        transform 160ms cubic-bezier(0.23, 1, 0.32, 1);
      @starting-style {
        opacity: 0;
        transform: scale(0.95);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .outline-panel {
        transition: opacity 150ms ease;
        @starting-style {
          opacity: 0;
          transform: none;
        }
      }
    }
  `,
  host: {
    class: 'pointer-events-none absolute top-14 right-3 z-20 flex flex-col items-end',
    '(document:keydown.escape)': 'onEscape()',
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
  },
  template: `
    @if (visible()) {
      <div
        class="pointer-events-auto relative flex flex-col items-end"
        data-testid="thread-outline"
      >
        <button
          type="button"
          class="bg-background/85 hover:bg-muted/90 border-border/60 text-muted-foreground hover:text-foreground focus-visible:ring-ring flex max-h-36 flex-col items-end gap-1 overflow-hidden rounded-lg border px-2 py-2 shadow-xs backdrop-blur-sm transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 outline-none focus-visible:ring-2"
          data-testid="thread-outline-toggle"
          [attr.aria-expanded]="open()"
          aria-label="Thread outline"
          i18n-aria-label
          title="Thread outline"
          i18n-title
          (click)="open.set(!open())"
        >
          @for (entry of railEntries(); track entry.key) {
            @switch (entry.kind) {
              @case ('turn') {
                <span
                  class="block h-[2px] shrink-0 rounded-full transition-colors duration-150"
                  [class.w-3.5]="entry.hasCheckpoint || entry.running"
                  [class.w-2.5]="!entry.hasCheckpoint && !entry.running"
                  [class.bg-primary]="entry.running"
                  [class.bg-destructive]="entry.outcome?._tag === 'failed'"
                  [class.bg-foreground/45]="!entry.running && entry.outcome?._tag !== 'failed'"
                ></span>
              }
              @case ('divider') {
                <span class="bg-border block h-px w-4 shrink-0"></span>
              }
              @case ('compaction') {
                <span class="bg-muted-foreground/40 block h-px w-3 shrink-0"></span>
              }
            }
          }
        </button>

        @if (open()) {
          <nav
            class="outline-panel bg-popover/95 border-border text-popover-foreground mt-1.5 flex max-h-[60vh] w-64 flex-col overflow-hidden rounded-xl border shadow-md backdrop-blur-md"
            aria-label="Thread outline"
            i18n-aria-label
            data-testid="thread-outline-panel"
          >
            <div class="border-border/60 flex items-center justify-between border-b px-3 py-1.5">
              <span class="text-muted-foreground text-xs font-medium" i18n>
                Outline (<span class="tabular-nums">{{ turnCount() }}</span
                >)
              </span>
              <button
                hlmBtn
                type="button"
                variant="ghost"
                size="icon"
                class="size-6 active:scale-[0.97] motion-reduce:active:scale-100"
                data-testid="thread-outline-close"
                aria-label="Close outline"
                i18n-aria-label
                (click)="open.set(false)"
              >
                ×
              </button>
            </div>
            <div class="flex flex-col gap-0.5 overflow-y-auto p-1.5">
              @for (entry of entries(); track entry.key) {
                @switch (entry.kind) {
                  @case ('turn') {
                    <button
                      type="button"
                      class="hover:bg-muted/80 focus-visible:ring-ring flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-[background-color,transform] duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 outline-none focus-visible:ring-2"
                      data-testid="thread-outline-item"
                      [attr.data-outline-turn]="entry.turnId"
                      (click)="select(entry.target)"
                    >
                      <span
                        class="text-muted-foreground min-w-5 shrink-0 text-right tabular-nums"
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
                      (click)="select(entry.target)"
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
                      (click)="entry.target !== null && select(entry.target)"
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
        }
      </div>
    }
  `,
})
export class ThreadOutlineComponent {
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly entries = input.required<ReadonlyArray<ThreadOutlineEntry>>();
  readonly jump = output<ThreadOutlineTarget>();

  protected readonly open = signal(false);
  protected readonly turnCount = computed(
    () => this.entries().filter((entry) => entry.kind === 'turn').length,
  );
  protected readonly visible = computed(() => this.turnCount() >= 2);
  /** Caps the collapsed tick rail to 20 evenly-spaced marks so 100-turn Threads stay compact. */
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

  protected select(target: ThreadOutlineTarget): void {
    this.jump.emit(target);
  }

  protected onEscape(): void {
    if (this.open()) this.open.set(false);
  }

  protected onDocumentPointerDown(event: Event): void {
    if (!this.open()) return;
    const target = event.target;
    if (target instanceof Node && !this.host.nativeElement.contains(target)) {
      this.open.set(false);
    }
  }
}
