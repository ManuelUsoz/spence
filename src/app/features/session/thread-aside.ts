import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { HlmTraceImports } from '@ui/trace';
import { HlmButtonImports } from '@ui/button';
import { MarkdownView } from '@ui/markdown';
import type {
  Compaction,
  ForkLineage,
  HandoffBoundary,
  Notice,
} from '../../../shared/sessions/sessions.rpc';
import type { ThreadAside } from './thread';

const isNotice = (item: Notice | Compaction | HandoffBoundary): item is Notice =>
  item._tag === 'Notice';
const isCompaction = (item: Notice | Compaction | HandoffBoundary): item is Compaction =>
  item._tag === 'Compaction';
const isHandoffBoundary = (item: Notice | Compaction | HandoffBoundary): item is HandoffBoundary =>
  item._tag === 'HandoffBoundary';

/** A Notice or Compaction shown in the thread, in order. */
@Component({
  selector: 'app-thread-aside',
  imports: [HlmTraceImports, HlmButtonImports, MarkdownView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'text-sm' },
  template: `
    @if (notice(); as notice) {
      @if (notice.sent; as sent) {
        <div
          class="border-border/70 bg-tray/40 max-w-[82%] overflow-hidden rounded-xl border text-[13.5px]"
          [class.w-full]="isLongSentMessage()"
          [class.w-fit]="!isLongSentMessage()"
          data-testid="message-sent"
        >
          <div
            class="flex items-center gap-1.5 px-3 py-2 text-xs"
            [class.border-b]="sentExpanded() && sentDescription() !== ''"
            [class.border-border/50]="sentExpanded() && sentDescription() !== ''"
          >
            <svg
              aria-hidden="true"
              class="text-muted-foreground size-3.5 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M5 12h14" />
              <path d="m12 5 7 7-7 7" />
            </svg>
            <span class="text-muted-foreground shrink-0" i18n>Sent to</span>
            <button
              type="button"
              class="text-foreground focus-visible:ring-ring min-w-0 cursor-pointer truncate rounded-xs font-medium transition-[color,transform] duration-150 ease-out hover:underline focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100"
              data-testid="message-sent-recipient"
              (click)="openRecipient.emit(sent)"
            >
              {{ sent.title }}
            </button>
            @if (sent.projectName) {
              <span class="text-muted-foreground shrink-0" i18n>in {{ sent.projectName }}</span>
            }
            @if (sent.queued) {
              <span
                class="bg-muted text-muted-foreground shrink-0 rounded-full px-1.5 py-0.5 text-[10px]"
                i18n
                >Queued</span
              >
            }
            @if (sentDescription() !== '') {
              <button
                hlmBtn
                type="button"
                variant="ghost"
                size="sm"
                class="text-muted-foreground hover:text-foreground ms-auto h-5 shrink-0 gap-1 px-1.5 text-[11px] font-normal transition-[color,background-color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
                [attr.aria-expanded]="sentExpanded()"
                [attr.aria-label]="sentExpanded() ? collapseLabel : expandLabel"
                data-testid="message-sent-toggle"
                (click)="toggleSentExpanded()"
              >
                <svg
                  aria-hidden="true"
                  class="size-3.5 transition-transform duration-150 ease-out motion-reduce:transition-none"
                  [class.rotate-90]="sentExpanded()"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            }
          </div>
          @if (sentDescription() !== '') {
            @if (sentExpanded()) {
              <div class="px-3.5 py-2.5 leading-relaxed" data-testid="message-sent-body">
                <app-markdown-view [text]="sentDescription()" [settled]="true" />
              </div>
            } @else {
              <button
                type="button"
                class="text-muted-foreground hover:text-foreground hover:bg-muted/30 focus-visible:ring-ring block w-full cursor-pointer px-3.5 py-2 text-start text-xs transition-[color,background-color,transform] duration-150 ease-out focus-visible:ring-2 focus-visible:outline-none active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100"
                data-testid="message-sent-preview"
                (click)="toggleSentExpanded()"
              >
                <span class="line-clamp-2">{{ sentDescription() }}</span>
              </button>
            }
          }
        </div>
      } @else {
        <div class="bg-muted border-border rounded-md border px-3 py-2">
          <p class="font-medium" [class.text-destructive]="notice.severity === 'error'">
            {{ notice.title }}
          </p>
          @if (notice.description; as description) {
            <p class="text-muted-foreground">{{ description }}</p>
          }
        </div>
      }
    }
    @if (compaction(); as compaction) {
      <div hlmTrace [attr.data-testid]="'compaction'" [attr.data-status]="compaction.status">
        <div hlmTraceCollapsible>
          <button hlmTraceCollapsibleTrigger hlmTraceLine>
            <span hlmTraceTitle i18n>Summary</span>
            <span class="text-muted-foreground ms-auto text-xs" data-testid="compaction-status">
              @switch (compaction.status) {
                @case ('running') {
                  <span i18n>Compacting…</span>
                }
                @case ('done') {
                  <span i18n>Compacted</span>
                }
                @case ('failed') {
                  <span i18n>Compaction failed</span>
                }
                @case ('cancelled') {
                  <span i18n>Compaction cancelled</span>
                }
              }
            </span>
          </button>
          <hlm-trace-collapsible-content>
            <p class="whitespace-pre-wrap">{{ compaction.summary }}</p>
          </hlm-trace-collapsible-content>
        </div>
      </div>
    }
    @if (handoff(); as boundary) {
      @if (boundary.kind === 'fork') {
        <div
          class="text-muted-foreground flex items-center gap-3 text-xs"
          data-testid="handoff-boundary"
          [attr.data-kind]="boundary.kind"
        >
          <span class="bg-border h-px flex-1"></span>
          <span class="flex min-w-0 max-w-full flex-wrap items-center justify-center gap-1.5">
            @if (forkLineage(); as lineage) {
              @if (lineage.sourceDeleted) {
                <span data-testid="fork-source-deleted" i18n>Source deleted</span>
                <span class="min-w-0 truncate" i18n
                  >(was {{ lineage.sourceTitle }} · Turn {{ lineage.sourceTurnNumber }}
                  @if (lineage.sourceProjectName; as projectName) {
                    · {{ projectName }}
                  }
                  )</span
                >
              } @else {
                <button
                  type="button"
                  class="hover:text-foreground max-w-full cursor-pointer truncate font-medium transition-[color,transform] duration-150 ease-out hover:underline active:scale-[0.98]"
                  data-testid="fork-source-link"
                  (click)="openSource.emit(lineage)"
                  i18n
                >
                  Forked from {{ lineage.sourceTitle }} · Turn {{ lineage.sourceTurnNumber }}
                  @if (lineage.sourceProjectName; as projectName) {
                    · {{ projectName }}
                  }
                </button>
              }
            } @else {
              <span class="font-medium" i18n>Forked session</span>
            }
          </span>
          <span class="bg-border h-px flex-1"></span>
        </div>
      } @else {
        <div hlmTrace data-testid="handoff-boundary" [attr.data-kind]="boundary.kind">
          <div hlmTraceCollapsible>
            <button hlmTraceCollapsibleTrigger hlmTraceLine>
              <span hlmTraceTitle>
                @if (boundary.kind === 'modelChange') {
                  <span i18n>Model handoff to {{ boundary.toModel ?? boundary.toAgentId }}</span>
                } @else if (boundary.kind === 'memoryLost') {
                  <span i18n>Summary handoff (restored context)</span>
                } @else {
                  <span i18n>Switched to {{ boundary.toAgentId }}</span>
                }
              </span>
              <span class="text-muted-foreground ms-auto text-xs" i18n>Inspect summary</span>
            </button>
            <hlm-trace-collapsible-content>
              <p class="whitespace-pre-wrap" data-testid="handoff-boundary-summary">
                {{ boundary.summary }}
              </p>
            </hlm-trace-collapsible-content>
          </div>
        </div>
      }
    }
  `,
})
export class ThreadAsideComponent {
  readonly item = input.required<ThreadAside>();
  readonly forkLineage = input<ForkLineage | undefined>(undefined);
  readonly openSource = output<ForkLineage>();
  readonly openRecipient = output<NonNullable<Notice['sent']>>();

  protected readonly expandLabel = $localize`Expand sent message`;
  protected readonly collapseLabel = $localize`Collapse sent message`;

  protected readonly notice = computed(() => {
    const item = this.item().item;
    return isNotice(item) ? item : null;
  });

  protected readonly sentDescription = computed(() => this.notice()?.description ?? '');

  protected readonly isLongSentMessage = computed(() => {
    const text = this.sentDescription();
    return text.length > 240 || text.split('\n').length > 4;
  });

  private readonly userExpanded = signal<boolean | null>(null);

  protected readonly sentExpanded = computed(
    () => this.userExpanded() ?? !this.isLongSentMessage(),
  );

  protected toggleSentExpanded(): void {
    this.userExpanded.set(!this.sentExpanded());
  }

  protected readonly compaction = computed(() => {
    const item = this.item().item;
    return isCompaction(item) ? item : null;
  });

  protected readonly handoff = computed(() => {
    const item = this.item().item;
    return isHandoffBoundary(item) ? item : null;
  });

  protected readonly status = computed(() => {
    const item = this.item().item;
    return item._tag === 'Compaction' ? item.status : undefined;
  });
}
