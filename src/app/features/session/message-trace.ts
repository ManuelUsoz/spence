import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { HlmButtonImports } from '@ui/button';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import type { MessageSender, SessionId } from '../../../shared/sessions/sessions.rpc';

export interface MessageTraceHop {
  readonly index: number;
  readonly sessionId: SessionId;
  readonly title: string;
  readonly projectId?: ProjectId;
  readonly projectName?: string;
  readonly deviceName?: string;
  readonly by: 'person' | 'agent';
  readonly canOpen: boolean;
}

/**
 * Collapsible hop/provenance trace for Session-to-Session Messages (both local
 * and across Paired Devices). Collapsed by default to stay calm in the thread.
 */
@Component({
  selector: 'app-message-trace',
  imports: [HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block mb-1' },
  template: `
    <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
      @if (sender().device; as device) {
        <span data-testid="message-provenance">
          @if (sender().by === 'agent') {
            <span i18n
              >From an Agent · {{ device.name }} · {{ sender().title }} in
              {{ sender().projectName ?? '' }}</span
            >
            @if (sender().permissionMode; as mode) {
              <span i18n>
                · asked under its
                {mode, select, ask {Ask} auto {Auto} other {{{ mode }}}} mode</span
              >
            }
          } @else {
            <span i18n
              >From you · {{ device.name }} · {{ sender().title }} in
              {{ sender().projectName ?? '' }}</span
            >
          }
        </span>
      } @else {
        <span class="italic" data-testid="message-provenance" i18n
          >Message from {{ sender().title }}</span
        >
      }
      @if (sender().needsUser) {
        <span class="italic" i18n>needs your answer</span>
      }

      <button
        hlmBtn
        type="button"
        variant="ghost"
        size="sm"
        class="text-muted-foreground hover:text-foreground h-5 gap-1 px-1.5 text-[11px] font-normal"
        [attr.aria-expanded]="expanded()"
        data-testid="message-trace-toggle"
        (click)="toggle()"
      >
        <span class="tabular-nums">{{ hopLabel() }}</span>
        <svg
          aria-hidden="true"
          class="size-3 transition-transform"
          [class.rotate-90]="expanded()"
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
    </div>

    @if (expanded()) {
      <div
        class="border-border/60 bg-tray/60 mt-1.5 flex flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-xs"
        data-testid="message-trace-details"
      >
        <ol class="flex flex-col gap-1">
          @for (hop of hops(); track hop.index) {
            <li class="flex flex-wrap items-center gap-1.5" data-testid="message-trace-hop">
              <span
                class="bg-muted text-muted-foreground inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] tabular-nums"
                >{{ hop.index }}</span
              >
              <span class="text-muted-foreground text-[11px]">
                @if (hop.by === 'person') {
                  <ng-container i18n>You</ng-container>
                } @else {
                  <ng-container i18n>Agent</ng-container>
                }
              </span>
              @if (hop.canOpen && hop.projectId; as projectId) {
                <button
                  type="button"
                  class="text-foreground hover:underline font-medium"
                  data-testid="message-trace-hop-open"
                  (click)="openHop(hop.sessionId, hop.title, projectId)"
                >
                  {{ hop.title }}
                </button>
              } @else {
                <span class="text-foreground font-medium">{{ hop.title }}</span>
              }
              @if (hop.projectName) {
                <span class="text-muted-foreground text-[11px]">in {{ hop.projectName }}</span>
              }
              @if (hop.deviceName) {
                <span
                  class="border-border/70 bg-background text-muted-foreground rounded border px-1 py-0.5 text-[10px]"
                  >{{ hop.deviceName }}</span
                >
              }
            </li>
          }
          <li class="text-muted-foreground flex items-center gap-1.5 text-[11px]">
            <span aria-hidden="true">↳</span>
            <span i18n>This session</span>
          </li>
        </ol>

        @if (hasMetadata()) {
          <div
            class="border-border/50 text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-1.5 text-[11px]"
          >
            @if (sender().permissionMode; as mode) {
              <span i18n>Permission: {mode, select, ask {Ask} auto {Auto} other {{{ mode }}}}</span>
            }
            @if (sender().exchangeId; as exchangeId) {
              <span>
                <span i18n>Exchange: </span>
                <code class="font-mono text-[11px]">{{ shortId(exchangeId) }}</code>
              </span>
            }
          </div>
        }
      </div>
    }
  `,
})
export class MessageTrace {
  readonly sender = input.required<MessageSender>();
  readonly openSession = output<{
    readonly sessionId: SessionId;
    readonly title: string;
    readonly projectId: ProjectId;
  }>();

  protected readonly expanded = signal(false);

  protected readonly hops = computed((): ReadonlyArray<MessageTraceHop> => {
    const s = this.sender();
    const chain = s.chain;
    if (chain !== undefined && chain.length > 0) {
      return chain.map((link, idx) => {
        const isLast = idx === chain.length - 1;
        const isLocal = link.deviceId === 'local' || (isLast && s.device === undefined);
        const title = link.sessionTitle ?? (isLast ? s.title : this.shortId(link.sessionId));
        const projectId = link.projectId ?? (isLast ? s.projectId : undefined);
        const projectName = link.projectName ?? (isLast ? s.projectName : undefined);
        const deviceName = link.deviceName ?? (isLast ? s.device?.name : undefined);
        const by = link.by ?? (isLast && s.by === 'person' ? 'person' : 'agent');
        return {
          index: idx + 1,
          sessionId: link.sessionId,
          title,
          ...(projectId === undefined ? {} : { projectId }),
          ...(projectName === undefined ? {} : { projectName }),
          ...(deviceName === undefined ? {} : { deviceName }),
          by,
          canOpen: isLocal && projectId !== undefined,
        };
      });
    }
    const isLocal = s.device === undefined;
    return [
      {
        index: 1,
        sessionId: s.sessionId,
        title: s.title,
        ...(s.projectId === undefined ? {} : { projectId: s.projectId }),
        ...(s.projectName === undefined ? {} : { projectName: s.projectName }),
        ...(s.device === undefined ? {} : { deviceName: s.device.name }),
        by: s.by === 'person' ? 'person' : 'agent',
        canOpen: isLocal && s.projectId !== undefined,
      },
    ];
  });

  protected readonly hopLabel = computed(() => {
    const count = Math.max(this.sender().hops ?? 0, this.hops().length);
    return count === 1 ? $localize`1 hop` : $localize`${count} hops`;
  });

  protected readonly hasMetadata = computed(
    () => this.sender().permissionMode !== undefined || this.sender().exchangeId !== undefined,
  );

  protected toggle(): void {
    this.expanded.update((open) => !open);
  }

  protected openHop(sessionId: SessionId, title: string, projectId: ProjectId): void {
    this.openSession.emit({ sessionId, title, projectId });
  }

  protected shortId(id: string): string {
    return id.length <= 12 ? id : `${id.slice(0, 12)}…`;
  }
}
