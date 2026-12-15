import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorFilePlus } from '@ng-icons/phosphor-icons/regular';
import { toast } from '@ui/toast';
import { HlmTooltipImports } from '@ui/tooltip';
import { Exit } from 'effect';
import type { SessionId } from '../../../shared/sessions/sessions.rpc';
import { BrowserPaneState } from '../../core/browser-pane';
import { ChangesPaneState } from '../../core/changes-pane';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';
import { FlowPaneState } from '../../core/flow-pane';
import { ViewModeState } from '../../core/view-mode';
import { WorkersPaneState } from '../../core/workers-pane';

/**
 * Permanent 50px far-right workspace icon rail mirroring `WorkspaceRail`.
 * Toggles the right-hand sidepanel between Changes, Workers, Flow, and Browser for the active Session,
 * and opens the active Session in VS Code from the bottom.
 */
@Component({
  selector: 'app-secondary-rail',
  imports: [HlmTooltipImports, NgIcon],
  providers: [provideIcons({ phosphorFilePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative z-20 flex h-full w-(--workspace-rail-width) shrink-0 bg-(--workspace-frame)',
  },
  template: `
    <nav
      aria-label="Workspace panels"
      i18n-aria-label
      data-testid="secondary-rail"
      class="text-sidebar-foreground flex h-full w-full flex-col items-center gap-1.5 py-2.5"
    >
      <button
        type="button"
        data-testid="open-changes"
        aria-label="Changes"
        i18n-aria-label
        [disabled]="sessionId() === null"
        [attr.aria-pressed]="changesOpen()"
        [attr.data-active]="changesOpen() ? 'true' : null"
        hlmTooltip="Changes"
        i18n-hlmTooltip
        position="left"
        class="focus-visible:ring-ring relative flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40"
        [class]="
          changesOpen()
            ? 'bg-sidebar-accent text-foreground'
            : 'text-muted-foreground hover:text-foreground'
        "
        (click)="toggleChanges()"
      >
        <ng-icon name="phosphorFilePlus" size="16" aria-hidden="true" />
      </button>

      <button
        type="button"
        data-testid="open-workers"
        aria-label="Workers"
        i18n-aria-label
        [disabled]="sessionId() === null"
        [attr.aria-pressed]="workersOpen()"
        [attr.data-active]="workersOpen() ? 'true' : null"
        hlmTooltip="Workers"
        i18n-hlmTooltip
        position="left"
        class="focus-visible:ring-ring relative flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40"
        [class]="
          workersOpen()
            ? 'bg-sidebar-accent text-foreground'
            : 'text-muted-foreground hover:text-foreground'
        "
        (click)="toggleWorkers()"
      >
        <svg
          aria-hidden="true"
          class="size-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M12 8V4H8" />
          <rect width="16" height="12" x="4" y="8" rx="2" />
          <path d="M2 14h2" />
          <path d="M20 14h2" />
          <path d="M15 13v2" />
          <path d="M9 13v2" />
        </svg>
        @if (activeWorkerCount() > 0) {
          <span
            data-testid="open-workers-count"
            class="bg-muted text-foreground absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] font-medium tabular-nums"
          >
            {{ activeWorkerCount() }}
          </span>
        }
      </button>

      @if (viewMode.mode() !== 'flow') {
        <button
          type="button"
          data-testid="toggle-flow"
          aria-label="Flow"
          i18n-aria-label
          [disabled]="sessionId() === null"
          [attr.aria-pressed]="flowOpen()"
          [attr.data-active]="flowOpen() ? 'true' : null"
          hlmTooltip="Flow"
          i18n-hlmTooltip
          position="left"
          class="focus-visible:ring-ring relative flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40"
          [class]="
            flowOpen()
              ? 'bg-sidebar-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          "
          (click)="toggleFlow()"
        >
          <svg
            class="size-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="5" width="6" height="5" rx="1" />
            <rect x="15" y="5" width="6" height="5" rx="1" />
            <rect x="15" y="14" width="6" height="5" rx="1" />
            <path d="M9 7.5h6" />
            <path d="M12 7.5v9h3" />
          </svg>
        </button>
      }

      <button
        type="button"
        data-testid="toggle-browser"
        aria-label="Browser"
        i18n-aria-label
        [disabled]="sessionId() === null || isRemote()"
        [attr.aria-pressed]="isRemote() ? null : browserOpen()"
        [attr.data-active]="!isRemote() && browserOpen() ? 'true' : null"
        [hlmTooltip]="browserTooltip()"
        position="left"
        class="focus-visible:ring-ring relative flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40"
        [class]="
          !isRemote() && browserOpen()
            ? 'bg-sidebar-accent text-foreground'
            : 'text-muted-foreground hover:text-foreground'
        "
        (click)="toggleBrowser()"
      >
        <svg
          class="size-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8" />
          <path d="M3.6 15h16.8" />
          <path d="M12 3a14.5 14.5 0 0 0 0 18" />
          <path d="M12 3a14.5 14.5 0 0 1 0 18" />
        </svg>
      </button>

      <div class="flex-1"></div>

      <button
        type="button"
        data-testid="open-vscode"
        aria-label="Open in VS Code"
        i18n-aria-label
        [disabled]="sessionId() === null || isRemote()"
        [hlmTooltip]="editorTooltip()"
        position="left"
        class="focus-visible:ring-ring text-muted-foreground hover:text-foreground relative flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-40"
        (click)="openInVsCode()"
      >
        <svg class="size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path
            d="M23.15 2.587 18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z"
          />
        </svg>
      </button>
    </nav>
  `,
})
export class SecondaryRail {
  readonly sessionId = input<SessionId | null>(null);
  readonly isRemote = input(false);
  readonly activeWorkerCount = input(0);

  private readonly changesPane = inject(ChangesPaneState);
  private readonly workersPane = inject(WorkersPaneState);
  private readonly flowPane = inject(FlowPaneState);
  private readonly browser = inject(BrowserPaneState);
  protected readonly viewMode = inject(ViewModeState);
  private readonly runtime = inject(EffectRuntime);

  protected readonly changesOpen = computed(() => this.changesPane.isOpen(this.sessionId()));
  protected readonly workersOpen = computed(() => this.workersPane.isOpen(this.sessionId()));
  protected readonly flowOpen = computed(() => this.flowPane.isOpen(this.sessionId()));
  protected readonly browserOpen = computed(
    () => !this.isRemote() && this.browser.isOpen(this.sessionId()),
  );
  protected readonly browserTooltip = computed(() =>
    this.isRemote() ? $localize`Browser is not available for remote Sessions` : $localize`Browser`,
  );

  protected readonly editorTooltip = computed(() =>
    this.isRemote()
      ? $localize`Open in VS Code is available for local Sessions only`
      : $localize`Open in VS Code`,
  );

  protected async openInVsCode(): Promise<void> {
    const sid = this.sessionId();
    if (sid === null || this.isRemote()) return;
    const exit = await this.runtime.run(
      DesktopApi.use((api) => api['SourceControl.openEditor']({ sessionId: sid })),
    );
    if (!Exit.isSuccess(exit) || !exit.value) toast.error($localize`Could not open VS Code.`);
  }

  protected toggleChanges(): void {
    const sid = this.sessionId();
    if (sid !== null) this.changesPane.toggle(sid);
  }

  protected toggleWorkers(): void {
    const sid = this.sessionId();
    if (sid !== null) this.workersPane.toggle(sid);
  }

  protected toggleFlow(): void {
    const sid = this.sessionId();
    if (sid !== null) this.flowPane.toggle(sid);
  }

  protected toggleBrowser(): void {
    const sid = this.sessionId();
    if (sid !== null && !this.isRemote()) void this.browser.toggle(sid);
  }
}
