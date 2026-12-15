import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorFolder } from '@ng-icons/phosphor-icons/regular';
import { HlmButtonImports } from '@ui/button';
import { ListViewEmpty } from '@ui/list-view-empty';
import { HlmSidebarImports } from '@ui/sidebar';
import { HlmToasterImports } from '@ui/sonner';
import {
  BROWSER_MAX_WIDTH,
  BROWSER_MIN_WIDTH,
  clampBrowserWidth,
} from '../../../shared/browser/browser.rpc';
import type { DeviceId } from '../../../shared/devices/devices.rpc';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import type { SessionId } from '../../../shared/sessions/sessions.rpc';
import {
  allTabLeaves,
  allTabPanels,
  findPanel,
  findProject,
} from '../../../shared/tabs/workspace-layout';
import {
  PanelId,
  type PaneId,
  type WorkspacePanel,
  type WorkspaceTab,
} from '../../../shared/tabs/tabs.rpc';
import { BROWSER_PANE_VIEW, BrowserPaneState } from '../../core/browser-pane';
import { CHANGES_PANE_VIEW, ChangesPaneState } from '../../core/changes-pane';
import { FLOW_PANE_VIEW, FlowPaneState } from '../../core/flow-pane';
import { ViewModeState } from '../../core/view-mode';
import { WORKERS_PANE_VIEW, WorkersPaneState } from '../../core/workers-pane';
import { DeviceScopeDirective } from '../../core/device-scope.directive';
import { FontPresets } from '../../core/font-presets';
import { Keymap } from '../../core/keymap';
import { IssuesState } from '../../core/issues-state';
import { UsageState } from '../../core/usage-state';
import { PanelRegistry, type PanelRenderContext } from '../../core/panel-registry';
import { PULL_REQUESTS_PAGE_VIEW, PullRequestsState } from '../../core/pull-requests-state';
import { RemoteDevices } from '../../core/remote-devices';
import { Tabs } from '../../core/tabs';
import { AppSidebar } from './app-sidebar';
import { AppTopbar } from './app-topbar';
import { EmptyWorkspace } from './empty-workspace';
import { FolderBrowserDialog } from './folder-browser-dialog';
import { PaneView } from './pane-view';
import { PanelSessionPicker } from './panel-session-picker';
import { type DeviceProject, ProjectsState } from './projects-state';
import { SendToSessionDialog } from './send-to-session-dialog';
import { SessionConfirmDialog } from './session-confirm-dialog';
import { AgentInstallNotifications } from './agent-install-notifications';
import { LowQuotaNotifications } from './low-quota-notifications';
import { SessionNotifications } from './session-notifications';
import { SessionsState } from './sessions-state';
import { SettingsPage } from './settings/settings-page';
import { SettingsState } from './settings-state';
import { TabSwitcher } from './tab-switcher';
import { SecondaryRail } from './secondary-rail';
import { StatusBar } from './status-bar';
import { WorkspaceRail } from './workspace-rail';
import { IssuesPage } from './issues-page';
import { WorktreesPage } from './worktrees-page';
import { WorktreesPageState } from './worktrees-page-state';
import { TerminalsPage } from './terminals-page';
import { UsagePage } from './usage-page';
import { TerminalsState } from '../../core/terminals-state';

const clampPaneWidth = (container: HTMLElement, width: number): number => {
  const maxAllowed =
    container.clientWidth > 0
      ? Math.min(BROWSER_MAX_WIDTH, Math.max(BROWSER_MIN_WIDTH, container.clientWidth - 320))
      : BROWSER_MAX_WIDTH;
  return Math.min(maxAllowed, clampBrowserWidth(width));
};

/**
 * The window's frame: a unified topbar on top, with the icon rail, collapsible sidebar, and
 * active Tab's Pane/Panel views (or a full-Tab `Changes`/`Workers` overlay), empty workspace state,
 * or Settings / Pull requests / no-Project router views below, plus the `Ctrl+Tab` switcher.
 */
@Component({
  selector: 'app-shell',
  imports: [
    DeviceScopeDirective,
    HlmButtonImports,
    HlmSidebarImports,
    HlmToasterImports,
    ListViewEmpty,
    NgComponentOutlet,
    NgIcon,
    AppSidebar,
    AppTopbar,
    EmptyWorkspace,
    PaneView,
    PanelSessionPicker,
    SettingsPage,
    FolderBrowserDialog,
    RouterOutlet,
    TabSwitcher,
    SecondaryRail,
    StatusBar,
    WorkspaceRail,
    IssuesPage,
    WorktreesPage,
    TerminalsPage,
    UsagePage,
    SessionConfirmDialog,
    SendToSessionDialog,
  ],
  providers: [
    provideIcons({ phosphorFolder }),
    SessionNotifications,
    AgentInstallNotifications,
    LowQuotaNotifications,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      hlmSidebarWrapper
      class="h-dvh min-h-0 w-full flex-col overflow-hidden bg-(--workspace-frame)"
    >
      <app-topbar />
      <div class="flex min-h-0 flex-1 overflow-hidden">
        <app-workspace-rail />
        <app-sidebar />
        <main
          hlmSidebarInset
          class="border-sidebar-border h-full min-h-0 min-w-0 overflow-hidden rounded-xl border md:peer-has-[[data-slot=sidebar][data-state=expanded]]:rounded-l-none md:peer-has-[[data-slot=sidebar][data-state=expanded]]:border-l-0"
        >
          @if (settings.open()) {
            <div class="min-h-0 flex-1 overflow-y-auto p-6 [scrollbar-gutter:stable]">
              <app-settings-page />
            </div>
          } @else if (usageState.open()) {
            <app-usage-page />
          } @else if (terminalsState.open()) {
            @if (activeProject(); as project) {
              @if (project.device === undefined) {
                <app-terminals-page [projectId]="project.id" />
              } @else {
                <p class="text-muted-foreground p-6 text-sm" i18n>
                  Terminals are available for Local Projects only.
                </p>
              }
            } @else {
              <p class="text-muted-foreground p-6 text-sm" i18n>
                Select a Project to view Terminals.
              </p>
            }
          } @else if (worktreesPageState.open()) {
            @if (activeProject(); as project) {
              <app-worktrees-page [project]="project" [appDeviceScope]="project.device" />
            }
          } @else if (issuesState.open()) {
            @if (activeProject(); as project) {
              @if (project.device === undefined) {
                <app-issues-page [projectId]="project.id" [projectName]="project.name" />
              } @else {
                <p class="text-muted-foreground p-6 text-sm" i18n>
                  Issues are available for Local Projects only.
                </p>
              }
            } @else {
              <p class="text-muted-foreground p-6 text-sm" i18n>Select a Project to view Issues.</p>
            }
          } @else if (prState.prPageOpen()) {
            @let project = activeProject();
            @if (prPageView !== null) {
              <ng-container
                *ngComponentOutlet="
                  prPageView;
                  inputs: {
                    projectId: project?.id ?? null,
                    projectName: project?.name ?? '',
                  }
                "
              />
            }
          } @else if (activeProject(); as project) {
            @if (tabs.activeTab(); as activeTab) {
              <div
                #splitContainer
                class="flex min-h-0 flex-1 overflow-hidden"
                data-testid="shell-split"
              >
                @if (tabs.activeTabOverlay(); as overlay) {
                  <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    <header
                      class="border-border/60 flex h-9 min-w-0 shrink-0 items-center gap-1.5 border-b px-3"
                      data-testid="tab-overlay-header"
                    >
                      <button
                        hlmBtn
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="text-muted-foreground -ms-1.5 max-w-64 px-1.5 font-normal"
                        data-testid="tab-overlay-back"
                        (click)="tabs.closeTabOverlay(activeTab.id)"
                      >
                        <svg
                          aria-hidden="true"
                          class="size-[13px] shrink-0"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        >
                          <path d="m15 18-6-6 6-6" />
                        </svg>
                        <span class="truncate">{{ overlaySessionTitle(overlay.sessionId) }}</span>
                      </button>
                      <span aria-hidden="true" class="text-muted-foreground/60 text-xs select-none"
                        >/</span
                      >
                      <span class="text-sm font-medium" data-testid="tab-overlay-title">
                        @if (overlay.kind === 'Changes') {
                          <ng-container i18n>Changes</ng-container>
                        } @else {
                          <ng-container i18n>Workers</ng-container>
                        }
                      </span>
                      <app-panel-session-picker
                        [tabId]="activeTab.id"
                        [projectId]="project.id"
                        [boundSessionId]="overlay.sessionId"
                      />
                    </header>
                    @if (overlayDefinition(); as def) {
                      <div
                        class="min-h-0 flex-1"
                        [class.flex]="overlay.kind === 'Changes'"
                        [class.flex-col]="overlay.kind === 'Changes'"
                        [class.overflow-y-auto]="overlay.kind !== 'Changes'"
                        [class.p-6]="overlay.kind !== 'Changes'"
                        [appDeviceScope]="project.device"
                        data-testid="tab-overlay-body"
                      >
                        <ng-container *ngComponentOutlet="def.component; inputs: overlayInputs()" />
                      </div>
                    }
                  </div>
                } @else if (activeTabLeaf(); as leaf) {
                  <app-pane-view
                    [tabId]="activeTab.id"
                    [pane]="leaf"
                    [projectId]="project.id"
                    [projectName]="project.name"
                    [focusedPanelId]="activeTab.focusedPanelId"
                  />
                }
                @if (activeRightPane(); as rightPane) {
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    [attr.aria-label]="
                      rightPane.kind === 'browser'
                        ? 'Resize Browser pane'
                        : rightPane.kind === 'changes'
                          ? 'Resize Changes pane'
                          : rightPane.kind === 'workers'
                            ? 'Resize Workers pane'
                            : 'Resize Flow pane'
                    "
                    [attr.aria-valuenow]="rightPaneWidth()"
                    [attr.aria-valuemin]="minBrowserWidth"
                    [attr.aria-valuemax]="maxBrowserWidth"
                    tabindex="0"
                    data-testid="browser-resize-handle"
                    class="bg-border hover:bg-ring/60 w-1 shrink-0 cursor-col-resize touch-none transition-colors select-none"
                    (pointerdown)="startResize($event, splitContainer, rightPane.sessionId)"
                    (keydown.arrowLeft)="nudgeWidth(splitContainer, rightPane.sessionId, 16)"
                    (keydown.arrowRight)="nudgeWidth(splitContainer, rightPane.sessionId, -16)"
                  ></div>
                  <aside
                    [attr.data-testid]="
                      rightPane.kind === 'browser'
                        ? 'browser-pane-container'
                        : rightPane.kind === 'changes'
                          ? 'changes-pane-container'
                          : rightPane.kind === 'workers'
                            ? 'workers-pane-container'
                            : 'flow-pane-container'
                    "
                    class="bg-background border-border/60 flex h-full shrink-0 flex-col border-l"
                    [style.width.px]="rightPaneWidth()"
                  >
                    @if (rightPane.kind === 'browser' && browserView; as view) {
                      <ng-container
                        *ngComponentOutlet="view; inputs: { sessionId: rightPane.sessionId }"
                      />
                    } @else if (rightPane.kind === 'changes' && changesView; as view) {
                      <header
                        class="border-border/60 flex h-9 shrink-0 items-center justify-between border-b px-3"
                      >
                        <span class="text-xs font-medium" i18n>Changes</span>
                        <button
                          hlmBtn
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          data-testid="changes-pane-close"
                          aria-label="Close Changes"
                          i18n-aria-label
                          class="text-muted-foreground -me-1 size-6 rounded-md"
                          (click)="closeChangesPane(rightPane.sessionId)"
                        >
                          <svg
                            class="size-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M18 6 6 18M6 6l12 12" />
                          </svg>
                        </button>
                      </header>
                      <div
                        class="flex min-h-0 flex-1 flex-col overflow-hidden"
                        [appDeviceScope]="rightPane.device"
                      >
                        <ng-container
                          *ngComponentOutlet="
                            view;
                            inputs: {
                              sessionId: rightPane.sessionId,
                              running: rightPane.running,
                            }
                          "
                        />
                      </div>
                    } @else if (rightPane.kind === 'workers' && workersView; as view) {
                      <ng-container
                        *ngComponentOutlet="
                          view;
                          inputs: {
                            sessionIdInput: rightPane.sessionId,
                            projectId: rightPane.projectId,
                            paneId: rightPane.paneId,
                            sidebar: true,
                          }
                        "
                      />
                    } @else if (rightPane.kind === 'flow' && flowView; as view) {
                      <ng-container
                        *ngComponentOutlet="
                          view;
                          inputs: {
                            sessionId: rightPane.sessionId,
                            canSwitchToBrowser: rightPane.canSwitchToBrowser,
                          }
                        "
                      />
                    }
                  </aside>
                }
              </div>
            } @else {
              <div class="min-h-0 flex-1 overflow-y-auto">
                <app-empty-workspace [project]="project" />
              </div>
            }
          } @else if (showNoProjects()) {
            <app-list-view-empty data-testid="no-projects-empty">
              <ng-icon empty-icon name="phosphorFolder" size="22" aria-hidden="true" />
              <span empty-title i18n>No Projects yet</span>
              <p empty-description class="text-muted-foreground text-sm" i18n>
                Add a Project folder to start a Session with your Agents.
              </p>
              <button
                hlmBtn
                type="button"
                size="sm"
                data-testid="empty-add-project"
                (click)="addProject()"
                i18n
              >
                Add Project
              </button>
            </app-list-view-empty>
          } @else {
            <div class="min-h-0 flex-1 overflow-y-auto p-6 [scrollbar-gutter:stable]">
              <router-outlet />
            </div>
          }
        </main>
        <app-secondary-rail
          [sessionId]="activeSessionForRail()"
          [isRemote]="activeProject()?.device !== undefined"
          [activeWorkerCount]="activeRailWorkerCount()"
        />
      </div>
      <app-status-bar
        [sessionId]="activeSessionForRail()"
        [projectId]="activeProject()?.id ?? null"
        [device]="activeProject()?.device"
      />
    </div>
    <app-tab-switcher />
    <app-folder-browser-dialog />
    <app-session-confirm-dialog />
    <app-send-to-session-dialog />
    <!-- prefers-color-scheme follows the Theme Setting: main sets nativeTheme.themeSource. -->
    <hlm-toaster theme="system" />
  `,
})
export class Shell {
  protected readonly minBrowserWidth = BROWSER_MIN_WIDTH;
  protected readonly maxBrowserWidth = BROWSER_MAX_WIDTH;
  protected readonly tabs = inject(Tabs);
  private readonly registry = inject(PanelRegistry);
  protected readonly browserView = inject(BROWSER_PANE_VIEW);
  protected readonly changesView = inject(CHANGES_PANE_VIEW);
  protected readonly flowView = inject(FLOW_PANE_VIEW);
  protected readonly workersView = inject(WORKERS_PANE_VIEW);
  private readonly projects = inject(ProjectsState);
  protected readonly showNoProjects = computed(() => {
    const state = this.projects.state();
    return state.status === 'loaded' && this.projects.ordered().length === 0;
  });

  protected async addProject(): Promise<void> {
    const project = await this.projects.add();
    if (project !== null) this.tabs.switchProject(project.id);
  }
  private readonly sessionsState = inject(SessionsState);
  private readonly devices = inject(RemoteDevices);
  private readonly keymap = inject(Keymap);
  // Created here so the saved Font preset applies from the first screen, not only once Settings opens.
  protected readonly fonts = inject(FontPresets);
  protected readonly notifications = inject(SessionNotifications);
  protected readonly installNotifications = inject(AgentInstallNotifications);
  protected readonly lowQuotaNotifications = inject(LowQuotaNotifications);
  private readonly browser = inject(BrowserPaneState);
  private readonly changesPane = inject(ChangesPaneState);
  private readonly flow = inject(FlowPaneState);
  private readonly viewMode = inject(ViewModeState);
  private readonly workersPane = inject(WorkersPaneState);
  private readonly document = inject(DOCUMENT);
  protected readonly settings = inject(SettingsState);
  protected readonly prState = inject(PullRequestsState);
  protected readonly issuesState = inject(IssuesState);
  protected readonly worktreesPageState = inject(WorktreesPageState);
  protected readonly terminalsState = inject(TerminalsState);
  protected readonly usageState = inject(UsageState);
  protected readonly prPageView = inject(PULL_REQUESTS_PAGE_VIEW);
  private readonly destroyRef = inject(DestroyRef);
  private stopActiveDrag: (() => void) | undefined;

  protected readonly activeBrowserSession = computed((): SessionId | null => {
    if (this.settings.open()) return null;
    const project = this.activeProject();
    if (project === null || project.device !== undefined) return null;
    const overlay = this.tabs.activeTabOverlay();
    if (overlay !== null) return overlay.sessionId;
    const panel = this.tabs.focusedPanel();
    if (panel === null) return null;
    const spec = panel.spec;
    if (spec._tag === 'Session') {
      return spec.sessionId ?? null;
    }
    if (spec._tag === 'Changes' || spec._tag === 'Workers') {
      return spec.sessionId;
    }
    return null;
  });

  protected readonly browserPaneReady = computed(() => {
    const id = this.activeBrowserSession();
    return this.browserView !== null && id !== null && this.browser.isOpen(id);
  });

  protected readonly activeFlowSession = computed((): SessionId | null => {
    if (this.settings.open()) return null;
    if (this.tabs.activeTabOverlay() !== null) return null;
    const panel = this.tabs.focusedPanel();
    if (panel === null) return null;
    const spec = panel.spec;
    if (spec._tag === 'Session') {
      return spec.sessionId ?? null;
    }
    if (spec._tag === 'Changes' || spec._tag === 'Workers') {
      return spec.sessionId;
    }
    return null;
  });

  protected readonly activeSessionForRail = computed((): SessionId | null => {
    if (
      this.settings.open() ||
      this.usageState.open() ||
      this.terminalsState.open() ||
      this.worktreesPageState.open() ||
      this.issuesState.open() ||
      this.prState.prPageOpen()
    ) {
      return null;
    }
    return this.activeFlowSession();
  });

  protected readonly activeRailWorkerCount = computed((): number => {
    const sid = this.activeSessionForRail();
    if (sid === null) return 0;
    return (this.tabs.liveState(sid)?.workers ?? []).filter(
      (worker) => worker.state === 'running' || worker.state === 'requiresAction',
    ).length;
  });

  protected readonly activeRightPane = computed(
    ():
      | { readonly kind: 'browser'; readonly sessionId: SessionId }
      | {
          readonly kind: 'changes';
          readonly sessionId: SessionId;
          readonly running: boolean;
          readonly device: DeviceId | undefined;
        }
      | {
          readonly kind: 'workers';
          readonly sessionId: SessionId;
          readonly projectId: ProjectId;
          readonly paneId: PaneId | null;
        }
      | {
          readonly kind: 'flow';
          readonly sessionId: SessionId;
          readonly canSwitchToBrowser: boolean;
        }
      | null => {
      const browserSessionId = this.activeBrowserSession();
      if (this.browserPaneReady() && browserSessionId !== null) {
        return { kind: 'browser', sessionId: browserSessionId };
      }
      const flowSessionId = this.activeFlowSession();
      const project = this.activeProject();
      if (
        this.changesView !== null &&
        flowSessionId !== null &&
        this.changesPane.isOpen(flowSessionId)
      ) {
        const running =
          this.tabs.liveState(flowSessionId)?.runningTurn !== undefined ||
          this.tabs.sessionStatus(flowSessionId)?.status === 'working';
        return {
          kind: 'changes',
          sessionId: flowSessionId,
          running,
          device: project?.device,
        };
      }
      if (
        this.workersView !== null &&
        flowSessionId !== null &&
        project !== null &&
        this.workersPane.isOpen(flowSessionId)
      ) {
        return {
          kind: 'workers',
          sessionId: flowSessionId,
          projectId: project.id,
          paneId: null,
        };
      }
      if (
        this.viewMode.mode() !== 'flow' &&
        this.flowView !== null &&
        flowSessionId !== null &&
        this.flow.isOpen(flowSessionId)
      ) {
        return {
          kind: 'flow',
          sessionId: flowSessionId,
          canSwitchToBrowser: project?.device === undefined,
        };
      }
      return null;
    },
  );

  protected closeChangesPane(sessionId: SessionId): void {
    this.changesPane.close(sessionId);
  }

  protected readonly rightPaneWidth = computed(() =>
    this.browser.widthFor(this.activeRightPane()?.sessionId ?? null),
  );

  protected readonly browserWidth = computed(() =>
    this.browser.widthFor(this.activeBrowserSession()),
  );

  private readonly tabSwitcher = viewChild(TabSwitcher);
  private readonly overlayPanelId = PanelId.make('tab-overlay');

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

  protected readonly activeTabLeaf = computed(() => {
    const tab = this.tabs.activeTab();
    return tab === null ? null : (allTabLeaves(tab)[0] ?? null);
  });

  protected readonly overlayDefinition = computed(() => {
    const overlay = this.tabs.activeTabOverlay();
    return overlay === null ? undefined : this.registry.get(overlay.kind);
  });

  protected readonly overlayInputs = computed((): Readonly<Record<string, unknown>> => {
    const overlay = this.tabs.activeTabOverlay();
    const project = this.activeProject();
    const def = this.overlayDefinition();
    if (overlay === null || project === null || def === undefined) return {};
    const panel: WorkspacePanel = {
      id: this.overlayPanelId,
      spec: { _tag: overlay.kind, sessionId: overlay.sessionId },
    };
    const context: PanelRenderContext = {
      panel,
      paneId: overlay.sourcePaneId ?? null,
      projectId: project.id,
      projectName: project.name,
      focused: true,
    };
    return def.inputs !== undefined
      ? def.inputs(context)
      : { panel, projectId: project.id, projectName: project.name, focused: true };
  });

  constructor() {
    this.destroyRef.onDestroy(() => this.stopActiveDrag?.());
    this.registerShortcuts();
    effect(() => {
      const id = this.activeBrowserSession();
      untracked(() => this.browser.syncContext(id));
    });
    effect(() => {
      const projectId = this.activeProject()?.id ?? null;
      const prPageOpen = this.prState.prPageOpen();
      const activePrNumber = this.prState.selectedPrNumber();
      untracked(() => {
        if (projectId !== null) {
          this.prState.loadProject(projectId);
        }
        this.prState.setActiveView({ projectId, prPageOpen, activePrNumber });
      });
    });
    // Show the requested Tab when a Session is opened from a full-page view.
    effect(() => {
      this.tabs.activations();
      untracked(() => {
        this.settings.set(false);
        this.issuesState.open.set(false);
        this.worktreesPageState.open.set(false);
        if (this.prState.prPageOpen()) {
          this.prState.closePrPage(this.activeProject()?.id ?? null);
        }
      });
    });
    effect(() => {
      this.tabs.setSettingsOpen(this.settings.open());
    });
    effect(() => {
      const issue = this.issuesState.reference();
      if (issue === null) return;
      this.issuesState.reference.set(null);
      this.issuesState.open.set(false);
      const tab = this.tabs.newTab(issue.projectId);
      const panel = allTabPanels(tab)[0];
      if (panel !== undefined) this.issuesState.pendingDraft.set({ issue, panelId: panel.id });
    });
    effect(() => {
      const quote = this.terminalsState.pendingQuote();
      if (quote === null) return;
      this.terminalsState.pendingQuote.set(null);
      this.terminalsState.open.set(false);
      const projectId = this.activeProject()?.id;
      if (projectId === undefined) return;
      const tab = this.tabs.newTab(projectId);
      const panel = allTabPanels(tab)[0];
      if (panel !== undefined) this.terminalsState.pendingDraft.set({ quote, panelId: panel.id });
    });
    effect(() => {
      const projectId = this.issuesState.configureProject();
      if (projectId !== null) {
        this.issuesState.configureProject.set(null);
        this.settings.showProject(projectId);
      }
    });
    effect(() => {
      if (this.issuesState.openSettings() > 0) this.settings.show();
    });
    effect(() => {
      if (this.prState.openSettingsRequested() > 0) {
        untracked(() => this.settings.show());
      }
    });
    effect(() => {
      const state = this.projects.state();
      if (state.status !== 'loaded') return;
      const listed = new Set(state.projects.map((project) => project.id));
      for (const project of this.tabs.workspace().projects) {
        // A Remote Project's workspace is not the Local device's to close here.
        if (project.device === undefined && !listed.has(project.projectId)) {
          this.tabs.closeProject(project.projectId);
        }
      }
      const activeId = this.tabs.activeProjectId();
      if (
        activeId !== null &&
        this.tabs.projectDevice(activeId) === undefined &&
        this.projects.deviceOf(activeId) === undefined &&
        !listed.has(activeId)
      ) {
        this.tabs.closeProject(activeId);
      }
    });

    effect(() => {
      const action = this.prState.pendingSessionAction();
      if (action === null) return;
      this.prState.consumeSessionAction();
      this.settings.set(false);
      if (action._tag === 'referenceInSession') {
        const target = this.findEditableSessionTab(action.attachment.projectId);
        if (target !== null) {
          this.tabs.activateTab(target.tab.id);
          if (target.panelId !== null) {
            this.tabs.focusPanel(target.panelId);
          }
          if (target.sessionId !== undefined) {
            this.prState.queueAttachmentForSession(target.sessionId, action.attachment);
          } else {
            this.prState.queueDraftAttachmentForProject(
              action.attachment.projectId,
              action.attachment,
            );
          }
        } else {
          this.tabs.newTab(action.attachment.projectId);
          this.prState.queueDraftAttachmentForProject(
            action.attachment.projectId,
            action.attachment,
          );
        }
      } else {
        this.tabs.newTab(action.projectId);
        this.prState.setPendingDraftWorktreeForProject(action.projectId, {
          pr: action.pr,
          targetRemoteName: action.targetRemoteName,
        });
        this.prState.queueDraftAttachmentForProject(action.projectId, {
          kind: 'pullRequest',
          projectId: action.projectId,
          ref: action.pr.ref,
          title: action.pr.title,
          state: action.pr.state,
          headSha: action.pr.headSha,
          url: action.pr.url,
        });
      }
    });
  }

  private isEditableSession(sessionId: SessionId | undefined, projectId: ProjectId): boolean {
    if (sessionId === undefined) return true; // Draft session is editable
    const summaries = this.sessionsState.sessionsFor(projectId) ?? [];
    for (const summary of summaries) {
      if (summary.workers?.some((w) => w.sessionId === sessionId) === true) {
        return false;
      }
      if (summary.id === sessionId && summary.archivedAt !== undefined) return false;
    }
    return true;
  }

  private findEditableSessionTab(projectId: ProjectId): {
    readonly tab: WorkspaceTab;
    readonly panelId: PanelId | null;
    readonly sessionId: SessionId | undefined;
  } | null {
    const workspace = this.tabs.workspace();
    const project = findProject(workspace, projectId);
    if (project === undefined) return null;

    const inspectTab = (tab: WorkspaceTab) => {
      const focused = findPanel(workspace, tab.focusedPanelId);
      if (
        focused?.panel.spec._tag === 'Session' &&
        this.isEditableSession(focused.panel.spec.sessionId, projectId)
      ) {
        return { tab, panelId: focused.panel.id, sessionId: focused.panel.spec.sessionId };
      }
      for (const panel of allTabPanels(tab)) {
        if (
          panel.spec._tag === 'Session' &&
          this.isEditableSession(panel.spec.sessionId, projectId)
        ) {
          return { tab, panelId: panel.id, sessionId: panel.spec.sessionId };
        }
      }
      return null;
    };

    const active = this.tabs.activeTab();
    if (active !== null && this.tabs.activeProjectId() === projectId) {
      const match = inspectTab(active);
      if (match !== null) return match;
    }

    for (let i = project.tabs.length - 1; i >= 0; i -= 1) {
      const tab = project.tabs[i];
      if (tab === undefined) continue;
      const match = inspectTab(tab);
      if (match !== null) return match;
    }
    return null;
  }

  protected overlaySessionTitle(sessionId: SessionId): string {
    return (
      this.tabs.sessionStatus(sessionId)?.title ??
      this.sessionsState.titleFor(sessionId, $localize`New Session`)
    );
  }

  private registerShortcuts(): void {
    const destroyRef = this.destroyRef;

    this.keymap.register({
      binding: { mod: true, key: ',' },
      run: () => this.settings.show(),
      destroyRef,
    });

    this.keymap.register({
      binding: { mod: true, key: 't' },
      when: () => this.activeProject() !== null,
      run: () => {
        const project = this.activeProject();
        if (project !== null) this.tabs.newTab(project.id, project.device);
      },
      destroyRef,
    });

    this.keymap.register({
      binding: { mod: true, shift: true, key: 'f' },
      when: () => !this.settings.open() && this.activeFlowSession() !== null,
      run: () => {
        const sid = this.activeFlowSession();
        if (sid !== null) this.flow.toggle(sid, { focus: true });
      },
      destroyRef,
    });

    this.keymap.register({
      binding: { mod: true, key: 'w' },
      when: () =>
        !this.settings.open() &&
        (this.tabs.activeTabOverlay() !== null || this.tabs.focusedPanel() !== null),
      run: () => {
        if (this.tabs.activeTabOverlay() !== null) {
          this.tabs.closeTabOverlay();
          return;
        }
        const panel = this.tabs.focusedPanel();
        if (panel !== null) this.tabs.closePanel(panel.id);
      },
      destroyRef,
    });

    this.keymap.registerEscape({
      layer: 'dialog',
      when: () =>
        !this.settings.open() && this.tabs.activeTabOverlay() !== null && !this.keymap.modalOpen(),
      run: () => this.tabs.closeTabOverlay(),
      destroyRef,
    });

    this.keymap.register({
      binding: { ctrl: true, code: 'Tab' },
      when: () =>
        !this.settings.open() &&
        (this.tabs.tabs().length > 1 || this.projects.ordered().length > 1),
      run: () => this.tabSwitcher()?.step(1),
      destroyRef,
    });

    this.keymap.register({
      binding: { ctrl: true, shift: true, code: 'Tab' },
      when: () =>
        !this.settings.open() &&
        (this.tabs.tabs().length > 1 || this.projects.ordered().length > 1),
      run: () => this.tabSwitcher()?.step(-1),
      destroyRef,
    });

    for (let index = 0; index < 8; index += 1) {
      this.keymap.register({
        binding: { mod: true, code: `Digit${index + 1}` },
        when: () => !(this.tabSwitcher()?.open() ?? false) && this.tabs.tabs().length > index,
        run: () => this.tabs.activateIndex(index),
        destroyRef,
      });
    }

    this.keymap.register({
      binding: { mod: true, code: 'Digit9' },
      when: () => !(this.tabSwitcher()?.open() ?? false) && this.tabs.tabs().length > 0,
      run: () => this.tabs.activateLast(),
      destroyRef,
    });
  }

  protected startResize(event: PointerEvent, container: HTMLElement, sessionId: SessionId): void {
    event.preventDefault();
    this.stopActiveDrag?.();
    const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    if (target !== null && typeof target.setPointerCapture === 'function') {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in unit tests may have no active pointer id.
      }
    }
    const win = this.document.defaultView;
    if (win === null) return;
    const startX = event.clientX;
    const startWidth = this.browserWidth();
    let currentWidth = startWidth;

    const onMove = (moveEvent: PointerEvent) => {
      currentWidth = clampPaneWidth(container, startWidth + (startX - moveEvent.clientX));
      this.browser.setDragWidth(currentWidth);
    };

    const cleanup = () => {
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onEnd);
      win.removeEventListener('pointercancel', onEnd);
      this.stopActiveDrag = undefined;
    };

    const onEnd = () => {
      cleanup();
      void this.browser.commitWidth(sessionId, currentWidth);
    };

    this.stopActiveDrag = cleanup;
    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', onEnd);
    win.addEventListener('pointercancel', onEnd);
  }

  protected nudgeWidth(container: HTMLElement, sessionId: SessionId, delta: number): void {
    const next = clampPaneWidth(container, this.browserWidth() + delta);
    void this.browser.commitWidth(sessionId, next);
  }
}
