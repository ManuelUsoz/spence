import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  phosphorChat,
  phosphorGauge,
  phosphorGearSix,
  phosphorGitBranch,
  phosphorGitPullRequest,
  phosphorRecord,
  phosphorTerminal,
} from '@ng-icons/phosphor-icons/regular';
import { HlmKbdImports } from '@ui/kbd';
import { HlmTooltipImports } from '@ui/tooltip';
import { Keymap } from '../../core/keymap';
import { PullRequestsState } from '../../core/pull-requests-state';
import { IssuesState } from '../../core/issues-state';
import { Tabs } from '../../core/tabs';
import { TerminalsState } from '../../core/terminals-state';
import { UsageState } from '../../core/usage-state';
import { ProjectsState } from './projects-state';
import { WorktreesPageState } from './worktrees-page-state';
import { SettingsState } from './settings-state';

export interface RailNavItem {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
  readonly badge?: number;
  readonly select: () => void;
}

/**
 * Permanent 50px far-left workspace icon rail beside the collapsible Sessions sidebar.
 * Hosts top-level navigation (Sessions, Pull requests, Issues) and Settings pinned to the bottom.
 */
@Component({
  selector: 'app-workspace-rail',
  imports: [HlmKbdImports, HlmTooltipImports, NgIcon],
  providers: [
    provideIcons({
      phosphorChat,
      phosphorGauge,
      phosphorGearSix,
      phosphorGitBranch,
      phosphorGitPullRequest,
      phosphorRecord,
      phosphorTerminal,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative z-20 flex h-full w-(--workspace-rail-width) shrink-0 bg-(--workspace-frame)',
  },
  template: `
    <nav
      aria-label="Workspace"
      i18n-aria-label
      data-testid="workspace-rail"
      class="text-sidebar-foreground flex h-full w-full flex-col items-center gap-1.5 py-2.5"
    >
      @for (item of navItems(); track item.id) {
        <button
          type="button"
          [attr.data-testid]="'rail-nav-' + item.id"
          [attr.aria-label]="item.label"
          [attr.aria-current]="item.active ? 'page' : null"
          [attr.data-active]="item.active ? 'true' : null"
          [hlmTooltip]="item.label"
          position="right"
          class="focus-visible:ring-ring relative flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2"
          [class]="item.active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'"
          (click)="item.select()"
        >
          @switch (item.id) {
            @case ('sessions') {
              <ng-icon name="phosphorChat" size="16" aria-hidden="true" />
            }
            @case ('worktrees') {
              <ng-icon name="phosphorGitBranch" size="16" aria-hidden="true" />
            }
            @case ('terminals') {
              <ng-icon name="phosphorTerminal" size="16" aria-hidden="true" />
            }
            @case ('issues') {
              <ng-icon name="phosphorRecord" size="16" aria-hidden="true" />
            }
            @case ('pull-requests') {
              <ng-icon name="phosphorGitPullRequest" size="16" aria-hidden="true" />
              @if (item.badge !== undefined && item.badge > 0) {
                <span
                  data-testid="rail-nav-pull-requests-badge"
                  class="bg-muted text-foreground absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] font-medium tabular-nums"
                >
                  {{ item.badge }}
                </span>
              }
            }
          }
        </button>
      }

      <div class="flex-1"></div>

      <button
        type="button"
        data-testid="rail-nav-usage"
        aria-label="Usage"
        i18n-aria-label
        [attr.aria-current]="!settings.open() && usageState.open() ? 'page' : null"
        [attr.data-active]="!settings.open() && usageState.open() ? 'true' : null"
        hlmTooltip="Usage"
        position="right"
        class="focus-visible:ring-ring flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2"
        [class]="
          !settings.open() && usageState.open()
            ? 'text-foreground'
            : 'text-muted-foreground hover:text-foreground'
        "
        (click)="openUsage()"
      >
        <ng-icon name="phosphorGauge" size="16" aria-hidden="true" />
      </button>

      <button
        type="button"
        data-testid="open-settings"
        aria-label="Settings"
        i18n-aria-label
        [attr.aria-current]="settings.open() ? 'page' : null"
        [attr.data-active]="settings.open() ? 'true' : null"
        [hlmTooltip]="settingsTip"
        position="right"
        class="focus-visible:ring-ring flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors outline-none focus-visible:ring-2"
        [class]="
          settings.open() ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
        "
        (click)="settings.toggle()"
      >
        <ng-icon name="phosphorGearSix" size="16" aria-hidden="true" />
      </button>
    </nav>

    <ng-template #settingsTip>
      <span class="inline-flex items-center gap-1.5">
        <span i18n>Settings</span>
        <kbd hlmKbd class="font-mono font-normal">{{ keymap.format({ mod: true, key: ',' }) }}</kbd>
      </span>
    </ng-template>
  `,
})
export class WorkspaceRail {
  protected readonly keymap = inject(Keymap);
  protected readonly settings = inject(SettingsState);
  protected readonly usageState = inject(UsageState);
  private readonly projects = inject(ProjectsState);
  private readonly tabs = inject(Tabs);
  private readonly prState = inject(PullRequestsState);
  private readonly issuesState = inject(IssuesState);
  private readonly worktreesPageState = inject(WorktreesPageState);
  private readonly terminalsState = inject(TerminalsState);

  protected readonly activeProject = computed(() => {
    const ordered = this.projects.ordered();
    const activeId = this.tabs.activeProjectId();
    const matched = activeId === null ? undefined : ordered.find((p) => p.id === activeId);
    return matched ?? this.projects.lastUsed() ?? ordered[0] ?? null;
  });

  protected readonly openPrCount = computed(() =>
    this.prState.openCountForProject(this.activeProject()?.id ?? null),
  );

  protected openSessions(): void {
    this.usageState.close();
    this.terminalsState.open.set(false);
    this.issuesState.open.set(false);
    this.worktreesPageState.open.set(false);
    this.settings.set(false);
    this.prState.closePrPage(this.activeProject()?.id ?? null);
    if (this.tabs.activeTabOverlay() !== null) {
      this.tabs.closeTabOverlay();
    }
  }

  protected openUsage(): void {
    this.openSessions();
    this.usageState.openUsage();
  }

  protected openPullRequests(): void {
    this.usageState.close();
    this.terminalsState.open.set(false);
    this.issuesState.open.set(false);
    this.worktreesPageState.open.set(false);
    this.settings.set(false);
    if (this.tabs.activeTabOverlay() !== null) {
      this.tabs.closeTabOverlay();
    }
    this.prState.openPrPage(this.activeProject()?.id ?? null);
  }

  protected openTerminals(): void {
    this.openSessions();
    this.terminalsState.open.set(true);
  }

  protected openIssues(): void {
    this.openSessions();
    this.issuesState.open.set(true);
  }

  protected readonly navItems = computed<ReadonlyArray<RailNavItem>>(() => [
    {
      id: 'sessions',
      label: $localize`Sessions`,
      active:
        !this.settings.open() &&
        !this.usageState.open() &&
        !this.prState.prPageOpen() &&
        !this.issuesState.open() &&
        !this.worktreesPageState.open() &&
        !this.terminalsState.open(),
      select: () => this.openSessions(),
    },
    {
      id: 'pull-requests',
      label: $localize`Pull requests`,
      active:
        !this.settings.open() &&
        this.prState.prPageOpen() &&
        !this.issuesState.open() &&
        !this.terminalsState.open(),
      ...(this.openPrCount() > 0 ? { badge: this.openPrCount() } : {}),
      select: () => this.openPullRequests(),
    },
    {
      id: 'issues',
      label: $localize`Issues`,
      active: !this.settings.open() && this.issuesState.open() && !this.terminalsState.open(),
      select: () => this.openIssues(),
    },
    ...(this.activeProject() === null
      ? []
      : [
          {
            id: 'worktrees',
            label: $localize`Worktrees`,
            active: !this.settings.open() && this.worktreesPageState.open(),
            select: () => {
              this.openSessions();
              this.worktreesPageState.open.set(true);
            },
          },
        ]),
    {
      id: 'terminals',
      label: $localize`Terminals`,
      active: !this.settings.open() && this.terminalsState.open(),
      select: () => this.openTerminals(),
    },
  ]);
}
