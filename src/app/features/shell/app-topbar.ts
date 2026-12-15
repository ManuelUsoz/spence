import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject } from '@angular/core';
import { HlmBreadcrumbImports } from '@ui/breadcrumb';
import { HlmKbdImports } from '@ui/kbd';
import { HlmSidebarImports } from '@ui/sidebar';
import { HlmTooltipImports } from '@ui/tooltip';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import { WorktreesPageState } from './worktrees-page-state';
import { IssuesState } from '../../core/issues-state';
import { Keymap } from '../../core/keymap';
import { PullRequestsState } from '../../core/pull-requests-state';
import { RemoteDevices } from '../../core/remote-devices';
import { Tabs } from '../../core/tabs';
import { HostChip } from './host-chip';
import { AppProjectSwitcher } from './project-switcher';
import { type DeviceProject, ProjectsState } from './projects-state';
import { SettingsState } from './settings-state';
import { TabStrip } from './tab-strip';
import { WindowControls, WindowFrame } from './window-controls';

/**
 * Unified topbar above the workspace rail, sidebar, and main pane:
 * left side houses the brand mark, Project switcher, New Session button, and sidebar toggle;
 * right side houses the per-Project Tab strip, Settings breadcrumb header, or Host chip, then the window controls.
 * It is the window's title bar: its empty space drags the window (`data-window-drag`, see src/styles.css) and
 * double-clicking it maximizes; on macOS it leaves room at the left for the native traffic lights.
 */
@Component({
  selector: 'app-topbar',
  imports: [
    HlmBreadcrumbImports,
    HlmKbdImports,
    HlmSidebarImports,
    HlmTooltipImports,
    AppProjectSwitcher,
    HostChip,
    TabStrip,
    WindowControls,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0' },
  template: `
    <header
      data-testid="app-topbar"
      data-window-drag
      class="flex h-(--topbar-height) min-w-0 items-center"
      [class]="{ 'pl-[72px]': frame.nativeControls(), 'pr-1.5': frame.drawsControls() }"
    >
      <div
        data-testid="topbar-left"
        class="flex h-full w-[calc(var(--workspace-rail-width)+var(--sidebar-width))] shrink-0 items-center gap-1.5 pr-2"
      >
        <div class="flex w-(--workspace-rail-width) shrink-0 items-center justify-center">
          <button
            type="button"
            data-testid="rail-brand"
            [attr.aria-label]="projectMarkLabel()"
            [hlmTooltip]="projectMarkLabel()"
            position="bottom"
            class="focus-visible:ring-ring flex size-8 shrink-0 items-center justify-center rounded-xl bg-transparent outline-none select-none focus-visible:ring-2"
            [class]="
              activeProject() !== null || settings.open()
                ? 'hover:bg-sidebar-accent cursor-pointer'
                : 'cursor-default'
            "
            (click)="openSessions()"
          >
            <svg
              aria-hidden="true"
              class="text-muted-foreground size-5 dark:hidden"
              viewBox="40 78 430 430"
              fill="currentColor"
            >
              <path
                fill-rule="evenodd"
                d="M145 92h211l48 34.5-48 34.5H145V92Zm193 24a10.5 10.5 0 1 0 0 21 10.5 10.5 0 0 0 0-21Z"
              />
              <rect x="145" y="174" width="74" height="74" rx="6" />
              <rect x="145" y="261" width="222" height="72" rx="6" />
              <rect x="293" y="346" width="74" height="74" rx="6" />
              <path d="M150 433h217v71H184l-79-50 45-21Z" />
            </svg>
            <img
              src="icon.png"
              alt=""
              aria-hidden="true"
              class="hidden size-5 rounded-md object-contain dark:block"
            />
          </button>
        </div>

        <app-project-switcher class="min-w-0 flex-1" />

        @if (activeProject(); as project) {
          <button
            type="button"
            data-testid="new-session"
            class="hover:bg-sidebar-accent text-muted-foreground hover:text-foreground focus-visible:ring-ring flex size-8 shrink-0 items-center justify-center rounded-lg outline-none focus-visible:ring-2"
            [hlmTooltip]="newSessionTip"
            position="bottom"
            aria-label="New Session"
            i18n-aria-label
            (click)="newSession(project.id)"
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
              <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.4 2.6a2.1 2.1 0 1 1 3 3L12 15l-4 1 1-4Z" />
            </svg>
          </button>
        }

        <button
          hlmSidebarTrigger
          size="icon-lg"
          srOnlyText="Toggle sidebar"
          i18n-srOnlyText
          class="hover:bg-sidebar-accent text-muted-foreground hover:text-foreground shrink-0 rounded-lg"
        ></button>
      </div>

      <div class="flex h-full min-w-0 flex-1 items-center gap-2 px-2">
        @if (settings.open()) {
          <div class="flex min-w-0 flex-1 items-center gap-2 px-1" data-testid="settings-header">
            <nav hlmBreadcrumb aria-label="Breadcrumb" i18n-aria-label class="min-w-0 flex-1">
              <ol hlmBreadcrumbList class="flex-nowrap text-sm">
                <li hlmBreadcrumbItem class="min-w-0">
                  <button
                    type="button"
                    class="hover:bg-sidebar-accent text-muted-foreground hover:text-foreground focus-visible:ring-ring -mx-2 h-7 max-w-64 truncate rounded-lg px-2 outline-none focus-visible:ring-2"
                    data-testid="settings-back"
                    (click)="settings.set(false)"
                  >
                    {{ settingsBackLabel() }}
                  </button>
                </li>
                <li hlmBreadcrumbSeparator></li>
                <li hlmBreadcrumbItem>
                  <h1 hlmBreadcrumbPage class="font-medium" i18n>Settings</h1>
                </li>
              </ol>
            </nav>
            <span class="text-muted-foreground hidden shrink-0 text-xs sm:inline" i18n
              >Changes apply at once</span
            >
            <app-host-chip />
          </div>
        } @else if (prState.prPageOpen() || issuesState.open() || worktreesPageState.open()) {
          <div class="flex-1"></div>
          <app-host-chip />
        } @else if (activeProject() !== null) {
          <app-tab-strip class="min-w-0 flex-1" />
        } @else {
          <div class="flex-1"></div>
          <app-host-chip />
        }
      </div>

      <app-window-controls />
    </header>

    <ng-template #newSessionTip>
      <span class="inline-flex items-center gap-1.5">
        <span i18n>New Session</span>
        <kbd hlmKbd class="font-mono font-normal">{{ keymap.format({ mod: true, key: 'n' }) }}</kbd>
      </span>
    </ng-template>
  `,
})
export class AppTopbar {
  private readonly destroyRef = inject(DestroyRef);
  protected readonly keymap = inject(Keymap);
  protected readonly frame = inject(WindowFrame);
  protected readonly settings = inject(SettingsState);
  protected readonly issuesState = inject(IssuesState);
  protected readonly worktreesPageState = inject(WorktreesPageState);
  protected readonly prState = inject(PullRequestsState);
  private readonly projects = inject(ProjectsState);
  private readonly tabs = inject(Tabs);
  private readonly devices = inject(RemoteDevices);

  protected readonly activeProject = computed((): DeviceProject | null => {
    const ordered = this.projects.ordered();
    const activeId = this.tabs.activeProjectId();
    if (activeId !== null) {
      const matched = this.projects.known(activeId);
      if (matched !== undefined) return matched;
      const device = this.tabs.projectDevice(activeId);
      if (device !== undefined) {
        return {
          id: activeId,
          name: this.devices.nameOf(device) ?? '',
          path: '',
          addedAt: 0,
          lastUsedAt: 0,
          settings: {},
          folderMissing: false,
          device,
        };
      }
    }
    return this.projects.lastUsed() ?? ordered[0] ?? null;
  });

  protected readonly projectMarkLabel = computed((): string => {
    const project = this.activeProject();
    if (project === null) return $localize`Spence — No Project yet`;
    const device =
      project.device === undefined ? null : (this.devices.nameOf(project.device) ?? null);
    return device === null
      ? $localize`${project.name}:project: — Sessions`
      : $localize`${project.name}:project: (${device}:device:) — Sessions`;
  });

  protected readonly settingsBackLabel = computed((): string => {
    const activeTab = this.tabs.activeTab();
    if (activeTab !== null) return this.tabs.tabTitle(activeTab).label;
    return this.activeProject()?.name ?? 'Spence';
  });

  constructor() {
    this.keymap.register({
      binding: { mod: true, key: 'n' },
      run: () => {
        const project = this.activeProject();
        if (project !== null) this.newSession(project.id);
        else void this.addProject();
      },
      destroyRef: this.destroyRef,
    });
  }

  protected openSessions(): void {
    this.issuesState.open.set(false);
    this.worktreesPageState.open.set(false);
    this.settings.set(false);
    this.prState.closePrPage(this.activeProject()?.id ?? null);
    if (this.tabs.activeTabOverlay() !== null) {
      this.tabs.closeTabOverlay();
    }
  }

  protected newSession(projectId: ProjectId): void {
    this.tabs.startDraft(projectId, this.projects.deviceOf(projectId));
  }

  private async addProject(): Promise<void> {
    const project = await this.projects.add();
    if (project !== null) this.tabs.switchProject(project.id);
  }
}
