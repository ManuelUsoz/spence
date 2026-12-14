import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  DOCUMENT,
  Injector,
  type ElementRef,
  LOCALE_ID,
  computed,
  effect,
  inject,
  linkedSignal,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  phosphorCheck,
  phosphorGearSix,
  phosphorPlus,
  phosphorRows,
} from '@ng-icons/phosphor-icons/regular';
import { HlmButtonImports } from '@ui/button';
import { HlmDialogImports } from '@ui/dialog';
import { HlmInput } from '@ui/input';
import { HlmKbdImports } from '@ui/kbd';
import { HlmLabel } from '@ui/label';
import { HlmPopoverImports } from '@ui/popover';
import { HlmSeparator } from '@ui/separator';
import { HlmSidebarImports } from '@ui/sidebar';
import { toast } from '@ui/toast';
import { HlmTooltipImports } from '@ui/tooltip';
import { Effect, Schedule, Stream } from 'effect';
import type { DeviceId } from '../../../shared/devices/devices.rpc';
import type { CustomGroup, CustomGroupId, ProjectId } from '../../../shared/projects/projects.rpc';
import {
  isAttentionStatus,
  type LiveState,
  type SessionChange,
  type SessionId,
  type SessionSummary,
  type SessionWorkerSummary,
} from '../../../shared/sessions/sessions.rpc';
import type { PanelId } from '../../../shared/tabs/tabs.rpc';
import {
  DEFAULT_SIDEBAR_GROUPING,
  type SidebarGroupingMode,
} from '../../../shared/settings/settings.rpc';
import { allTabPanels, MAX_PANES_PER_TAB } from '../../../shared/tabs/workspace-layout';
import { DesktopApi } from '../../core/desktop-api';
import { onDevice } from '../../core/device-scope';
import { EffectRuntime } from '../../core/effect-runtime';
import { RemoteDevices } from '../../core/remote-devices';
import { isTextInputTarget, Keymap } from '../../core/keymap';
import { Tabs, titleOf, type OpenSession } from '../../core/tabs';
import { type DeviceProject, ProjectsState } from './projects-state';
import {
  archived,
  capSessions,
  folderNameOf,
  groupByAgent,
  groupByStatus,
  groupByWorktree,
  groupCustom,
  groupFlat,
  groupTodayEarlier,
  listed,
  normalizeWorktreePath,
  SESSION_CAP,
  sessionTitle,
  shortAge,
  type SessionGroup,
  type WorktreeInfo,
} from './session-groups';
import {
  type RowClickEvent,
  SessionList,
  type SessionRow,
  type SidebarWorkerRow,
} from './session-list';
import { SessionsState, type SessionTarget } from './sessions-state';
import { SettingsState } from './settings-state';

const listSessions = (projectId: ProjectId, device: DeviceId | undefined) =>
  Effect.gen(function* () {
    const api = yield* DesktopApi;
    return yield* api['Session.list']({ projectId });
  }).pipe(onDevice(device));

/** Each Project's Sessions, asked of the Device the Project belongs to. */
const listAllSessions = (
  projectIds: ReadonlyArray<ProjectId>,
  deviceOf: (projectId: ProjectId) => DeviceId | undefined,
) =>
  Effect.all(
    projectIds.map((projectId) =>
      Effect.map(
        Effect.exit(listSessions(projectId, deviceOf(projectId))),
        (exit) => [projectId, exit] as const,
      ),
    ),
    { concurrency: 'unbounded' },
  );

const sessionChanges = Effect.gen(function* () {
  const api = yield* DesktopApi;
  return api['Session.changes']();
});

const getGlobalSidebarGrouping = Effect.gen(function* () {
  const api = yield* DesktopApi;
  return (yield* api['Settings.get']()).sidebarGrouping ?? DEFAULT_SIDEBAR_GROUPING;
});

const setProjectSidebarGrouping = (
  id: ProjectId,
  sidebarGrouping: SidebarGroupingMode,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.setSettings']({ id, patch: { sidebarGrouping } })).pipe(
    onDevice(device),
  );

const createProjectCustomGroup = (id: ProjectId, name: string, device: DeviceId | undefined) =>
  DesktopApi.use((api) => api['Projects.createCustomGroup']({ id, name })).pipe(onDevice(device));

const renameProjectCustomGroup = (
  id: ProjectId,
  groupId: CustomGroupId,
  name: string,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.renameCustomGroup']({ id, groupId, name })).pipe(
    onDevice(device),
  );

const deleteProjectCustomGroup = (
  id: ProjectId,
  groupId: CustomGroupId,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.deleteCustomGroup']({ id, groupId })).pipe(
    onDevice(device),
  );

const reorderProjectCustomGroups = (
  id: ProjectId,
  groupIds: ReadonlyArray<CustomGroupId>,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Projects.reorderCustomGroups']({ id, groupIds })).pipe(
    onDevice(device),
  );

const moveSessionsToGroup = (
  sessionIds: ReadonlyArray<SessionId>,
  customGroupId: CustomGroupId | null,
  device: DeviceId | undefined,
) =>
  DesktopApi.use((api) => api['Session.moveToGroup']({ sessionIds, customGroupId })).pipe(
    onDevice(device),
  );

const listAgents = DesktopApi.use((api) => api['Agents.list']());

const listProjectWorktrees = (projectId: ProjectId, device: DeviceId | undefined) =>
  DesktopApi.use((api) => api['Worktrees.listProject']({ projectId })).pipe(onDevice(device));

const COLLAPSED_GROUPS_STORAGE_KEY = 'spence:sidebar-collapsed-groups';

const projectStorageKey = (project: DeviceProject): string =>
  `${project.device ?? 'local'}:${project.id}`;

const loadCollapsedGroups = (): ReadonlyMap<string, ReadonlySet<string>> => {
  try {
    const raw = globalThis.localStorage?.getItem(COLLAPSED_GROUPS_STORAGE_KEY);
    if (!raw) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return new Map();
    const map = new Map<string, ReadonlySet<string>>();
    for (const [key, value] of Object.entries(parsed)) {
      if (Array.isArray(value)) {
        const keys = value.filter((item): item is string => typeof item === 'string');
        if (keys.length > 0) map.set(key, new Set(keys));
      }
    }
    return map;
  } catch {
    return new Map();
  }
};

const saveCollapsedGroups = (map: ReadonlyMap<string, ReadonlySet<string>>): void => {
  try {
    const obj: Record<string, ReadonlyArray<string>> = {};
    for (const [key, value] of map) {
      if (value.size > 0) obj[key] = [...value];
    }
    globalThis.localStorage?.setItem(COLLAPSED_GROUPS_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage quota or restricted-environment errors.
  }
};

/** A row with the metadata it is grouped by. */
type DatedRow = SessionRow & {
  readonly at: number;
  readonly agentId: string;
  readonly cwd?: string;
};

const workerStatus = (state: SessionWorkerSummary['state']): string => {
  switch (state) {
    case 'running':
      return $localize`:sidebar worker status:Working`;
    case 'requiresAction':
      return $localize`:sidebar worker status:Waiting`;
    case 'unknown':
      return $localize`:sidebar worker status:Reconnecting`;
    case 'idle':
      return $localize`:sidebar worker status:Idle`;
  }
};

const roleLabel = (role: string): string => {
  switch (role) {
    case 'Worker':
      return $localize`:sidebar workflow role:Worker`;
    case 'Verifier':
      return $localize`:sidebar workflow role:Verifier`;
    case 'Planner':
      return $localize`:sidebar workflow role:Planner`;
    case 'Task Breaker':
      return $localize`:sidebar workflow role:Task Breaker`;
    case 'Implementer':
      return $localize`:sidebar workflow role:Implementer`;
    default:
      return role;
  }
};

const someWorker = (
  workers: ReadonlyArray<SidebarWorkerRow>,
  predicate: (worker: SidebarWorkerRow) => boolean,
): boolean => workers.some((worker) => predicate(worker) || someWorker(worker.workers, predicate));

type RawSessionsLoad =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'loaded'; readonly raw: ReadonlyArray<SessionSummary> };

type SessionsLoad =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'loaded'; readonly sessions: ReadonlyArray<SessionSummary> };

const displayTitle = (
  session: SessionSummary,
  live: LiveState | undefined,
): { readonly title: string; readonly untitled: boolean } => {
  const resolved = live !== undefined ? titleOf(live.title) : titleOf(session.title);
  return {
    title: resolved ?? $localize`New Session`,
    untitled: resolved === null,
  };
};

/**
 * The sidebar: search on top and the active Project's Sessions below as Needs you, Today
 * and Earlier groups (capped, with Show more) and an Archived fold.
 */
@Component({
  selector: 'app-sidebar',
  imports: [
    NgIcon,
    HlmButtonImports,
    HlmDialogImports,
    HlmInput,
    HlmLabel,
    HlmPopoverImports,
    HlmSeparator,
    HlmSidebarImports,
    HlmKbdImports,
    HlmTooltipImports,
    SessionList,
  ],
  providers: [provideIcons({ phosphorCheck, phosphorGearSix, phosphorPlus, phosphorRows })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'peer' },
  template: `
    <hlm-sidebar
      collapsible="offcanvas"
      sidebarContainerClass="border-sidebar-border top-(--topbar-height)! h-[calc(100svh-var(--topbar-height))]! overflow-hidden rounded-tl-xl border-t border-l data-[side=left]:left-(--workspace-rail-width)! data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--workspace-rail-width)-var(--sidebar-width))]! [&>[data-slot=sidebar-inner]]:bg-background"
      srOnlySheetTitle="Sidebar"
      i18n-srOnlySheetTitle
      srOnlySheetDescription="Displays the mobile sidebar."
      i18n-srOnlySheetDescription
    >
      <div hlmSidebarHeader class="gap-1 p-2">
        @if (current() !== null) {
          <div class="flex items-center gap-1">
            <div class="relative min-w-0 flex-1">
              <svg
                class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5" />
              </svg>
              <input
                #sessionSearchInput
                hlmSidebarInput
                data-testid="session-search"
                class="w-full rounded-lg pl-8"
                placeholder="Search"
                i18n-placeholder
                aria-label="Search this Project"
                i18n-aria-label
                [hlmTooltip]="searchTip"
                position="right"
                [value]="query()"
                (input)="query.set($any($event.target).value)"
              />
            </div>
            <hlm-popover sideOffset="4" align="end">
              <button
                hlmPopoverTrigger
                hlmBtn
                type="button"
                variant="ghost"
                size="icon-sm"
                class="text-muted-foreground hover:text-foreground shrink-0 transition-transform duration-150 active:scale-[0.97]"
                data-testid="sidebar-grouping-trigger"
                aria-label="Sidebar grouping"
                i18n-aria-label
              >
                <ng-icon
                  name="phosphorRows"
                  class="text-[length:--spacing(4)]"
                  aria-hidden="true"
                />
              </button>
              <div
                hlmPopoverContent
                *hlmPopoverPortal="let ctx"
                class="flex w-48 flex-col gap-0.5 p-1"
                data-testid="sidebar-grouping-popover"
              >
                <div class="text-muted-foreground px-2 py-1 text-xs font-medium" i18n>Group by</div>
                <button
                  type="button"
                  class="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2"
                  data-testid="grouping-option-time"
                  [attr.aria-pressed]="activeGroupingMode() === 'time'"
                  (click)="setProjectGrouping('time', ctx.close)"
                >
                  <span i18n>Time</span>
                  @if (activeGroupingMode() === 'time') {
                    <ng-icon
                      name="phosphorCheck"
                      class="text-[length:--spacing(3.5)]"
                      aria-hidden="true"
                    />
                  }
                </button>
                <button
                  type="button"
                  class="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2"
                  data-testid="grouping-option-flat"
                  [attr.aria-pressed]="activeGroupingMode() === 'flat'"
                  (click)="setProjectGrouping('flat', ctx.close)"
                >
                  <span i18n>Flat</span>
                  @if (activeGroupingMode() === 'flat') {
                    <ng-icon
                      name="phosphorCheck"
                      class="text-[length:--spacing(3.5)]"
                      aria-hidden="true"
                    />
                  }
                </button>
                <button
                  type="button"
                  class="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2"
                  data-testid="grouping-option-worktree"
                  [attr.aria-pressed]="activeGroupingMode() === 'worktree'"
                  (click)="setProjectGrouping('worktree', ctx.close)"
                >
                  <span i18n>Worktree</span>
                  @if (activeGroupingMode() === 'worktree') {
                    <ng-icon
                      name="phosphorCheck"
                      class="text-[length:--spacing(3.5)]"
                      aria-hidden="true"
                    />
                  }
                </button>
                <button
                  type="button"
                  class="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2"
                  data-testid="grouping-option-agent"
                  [attr.aria-pressed]="activeGroupingMode() === 'agent'"
                  (click)="setProjectGrouping('agent', ctx.close)"
                >
                  <span i18n>Agent</span>
                  @if (activeGroupingMode() === 'agent') {
                    <ng-icon
                      name="phosphorCheck"
                      class="text-[length:--spacing(3.5)]"
                      aria-hidden="true"
                    />
                  }
                </button>
                <button
                  type="button"
                  class="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2"
                  data-testid="grouping-option-status"
                  [attr.aria-pressed]="activeGroupingMode() === 'status'"
                  (click)="setProjectGrouping('status', ctx.close)"
                >
                  <span i18n>Status</span>
                  @if (activeGroupingMode() === 'status') {
                    <ng-icon
                      name="phosphorCheck"
                      class="text-[length:--spacing(3.5)]"
                      aria-hidden="true"
                    />
                  }
                </button>
                <button
                  type="button"
                  class="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2"
                  data-testid="grouping-option-custom"
                  [attr.aria-pressed]="activeGroupingMode() === 'custom'"
                  (click)="setProjectGrouping('custom', ctx.close)"
                >
                  <span i18n>Custom</span>
                  @if (activeGroupingMode() === 'custom') {
                    <ng-icon
                      name="phosphorCheck"
                      class="text-[length:--spacing(3.5)]"
                      aria-hidden="true"
                    />
                  }
                </button>
                @if (activeGroupingMode() === 'custom') {
                  <hlm-separator class="my-1" />
                  <button
                    type="button"
                    class="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-2"
                    data-testid="grouping-new-group"
                    (click)="openCreateGroupDialog(undefined, ctx.close)"
                  >
                    <ng-icon
                      name="phosphorPlus"
                      class="text-[length:--spacing(3.5)]"
                      aria-hidden="true"
                    />
                    <span i18n>New group…</span>
                  </button>
                }
                <hlm-separator class="my-1" />
                <button
                  type="button"
                  class="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-left text-xs outline-none focus-visible:ring-2"
                  data-testid="grouping-open-settings"
                  (click)="openGroupingSettings(ctx.close)"
                >
                  <ng-icon
                    name="phosphorGearSix"
                    class="text-[length:--spacing(3.5)]"
                    aria-hidden="true"
                  />
                  <span i18n>Default in Settings…</span>
                </button>
              </div>
            </hlm-popover>
          </div>
        } @else if (projects.state().status === 'loaded') {
          <p class="text-muted-foreground px-2 py-1 text-sm" data-testid="no-projects" i18n>
            No Projects yet.
          </p>
          <button
            type="button"
            data-testid="add-project"
            class="hover:bg-sidebar-accent focus-visible:ring-ring flex h-8 items-center gap-2 rounded-lg border px-2 text-left text-sm outline-none focus-visible:ring-2"
            (click)="addProject()"
          >
            <svg
              class="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span i18n>Add Project</span>
          </button>
          @for (device of devices.online(); track device.id) {
            <button
              type="button"
              data-testid="add-project-remote"
              class="hover:bg-sidebar-accent focus-visible:ring-ring flex h-8 items-center gap-2 rounded-lg border px-2 text-left text-sm outline-none focus-visible:ring-2"
              (click)="addProject(device.id)"
            >
              <svg
                class="size-4 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span class="truncate" i18n>Add Project on {{ device.name }}</span>
            </button>
          }
        }
      </div>

      <div hlmSidebarContent class="px-2">
        @if (current(); as project) {
          @switch (sessions().status) {
            @case ('loading') {
              <p class="text-muted-foreground px-2 py-1 text-sm" i18n>Loading…</p>
            }
            @case ('failed') {
              <p class="text-destructive px-2 py-1 text-sm" data-testid="sessions-failed" i18n>
                Could not load Sessions.
              </p>
            }
            @case ('loaded') {
              <app-session-list
                [groups]="groups()"
                [collapsedGroups]="collapsedGroups()"
                [customGroups]="customGroups()"
                [showNewGroupButton]="activeGroupingMode() === 'custom'"
                [customDragEnabled]="activeGroupingMode() === 'custom'"
                [hiddenCount]="hiddenCount()"
                [archived]="archivedRows()"
                [archivedOpen]="archivedOpen()"
                [selectedCount]="selectedIds().size"
                [selectedAllArchived]="selectedAllArchived()"
                (toggleGroup)="toggleGroup($event)"
                (createCustomGroup)="openCreateGroupDialog()"
                (renameCustomGroup)="renameCustomGroup($event.groupId, $event.name)"
                (deleteCustomGroup)="deleteCustomGroup($event)"
                (reorderCustomGroups)="reorderCustomGroups($event)"
                (dropSessionOnGroup)="moveFromRow($event.row, $event.customGroupId)"
                (menuMoveToGroup)="moveFromRow($event.row, $event.customGroupId)"
                (menuCreateGroupAndMove)="createGroupAndMoveFromRow($event)"
                (rowClick)="onRowClick($event)"
                (workerOpen)="openSidebarWorker($event, project.id)"
                (workerOpenInSplit)="openSidebarWorker($event, project.id, true)"
                (toggleSelect)="toggleSelect($event, project.id)"
                (extendSelection)="extendSelection($event, project.id)"
                (deleteKey)="archiveFromDelete($event)"
                (rename)="renameSession($event.id, $event.title)"
                (showMore)="showAll.set(true)"
                (toggleArchived)="toggleArchived()"
                (clearSelection)="clearSelection()"
                (menuOpen)="openSession($event.id)"
                (menuOpenInNewTab)="openSession($event.id)"
                (menuOpenInSplit)="openSessionInSplit($event.id)"
                (menuTogglePin)="togglePinFromRow($event)"
                (menuArchive)="archiveFromRow($event)"
                (menuUnarchive)="unarchiveFromRow($event)"
                (menuDelete)="deleteFromRow($event)"
                (unarchiveAll)="unarchiveAllArchived()"
                (deleteAllArchived)="deleteAllArchived()"
              />
              @if (groups().length === 0 && archivedRows().length === 0) {
                @if (query().trim() === '') {
                  <p
                    class="font-display text-muted-foreground px-2 py-6 text-center text-xl"
                    data-testid="sessions-empty"
                    i18n
                  >
                    No Sessions in {{ project.name }} yet.
                  </p>
                } @else {
                  <p
                    class="text-muted-foreground px-2 py-6 text-center text-sm"
                    data-testid="sessions-empty"
                    i18n
                  >
                    No Sessions match.
                  </p>
                }
              }
            }
          }
        }
      </div>
    </hlm-sidebar>

    <hlm-dialog
      [state]="createGroupOpen() ? 'open' : 'closed'"
      (stateChanged)="onCreateGroupStateChange($event)"
    >
      <hlm-dialog-content
        *hlmDialogPortal="let ctx"
        class="sm:max-w-[400px]"
        data-testid="create-custom-group-dialog"
      >
        <hlm-dialog-header>
          <h2 hlmDialogTitle i18n>New group</h2>
          <p hlmDialogDescription i18n>Create a custom group for this Project.</p>
        </hlm-dialog-header>
        <form class="flex flex-col gap-4" (submit)="submitCreateGroup($event)">
          <div class="flex flex-col gap-1.5">
            <label hlmLabel for="create-custom-group-name" i18n>Group name</label>
            <input
              #createGroupInput
              hlmInput
              id="create-custom-group-name"
              type="text"
              data-testid="create-custom-group-input"
              placeholder="Group name"
              i18n-placeholder
              [value]="createGroupName()"
              (input)="createGroupName.set($any($event.target).value)"
            />
          </div>
          <hlm-dialog-footer>
            <button
              hlmBtn
              type="button"
              variant="outline"
              data-testid="create-custom-group-cancel"
              (click)="closeCreateGroupDialog()"
              i18n
            >
              Cancel
            </button>
            <button
              hlmBtn
              type="submit"
              data-testid="create-custom-group-submit"
              [disabled]="createGroupName().trim().length === 0 || creatingGroup()"
              i18n
            >
              Create
            </button>
          </hlm-dialog-footer>
        </form>
      </hlm-dialog-content>
    </hlm-dialog>

    <ng-template #searchTip>
      <span class="inline-flex items-center gap-1.5">
        <span i18n>Search this Project</span>
        <kbd hlmKbd class="font-mono font-normal">{{ keymap.format({ mod: true, key: 'k' }) }}</kbd>
      </span>
    </ng-template>
  `,
})
export class AppSidebar {
  private readonly runtime = inject(EffectRuntime);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly locale = inject(LOCALE_ID);
  protected readonly keymap = inject(Keymap);
  protected readonly tabs = inject(Tabs);
  protected readonly projects = inject(ProjectsState);
  private readonly sessionsState = inject(SessionsState);
  private readonly settingsState = inject(SettingsState);
  protected readonly devices = inject(RemoteDevices);
  private readonly injector = inject(Injector);
  private readonly globalSidebarGrouping = signal<SidebarGroupingMode>(DEFAULT_SIDEBAR_GROUPING);
  private readonly collapsedByProject =
    signal<ReadonlyMap<string, ReadonlySet<string>>>(loadCollapsedGroups());

  private readonly sessionSearchInput =
    viewChild<ElementRef<HTMLInputElement>>('sessionSearchInput');

  private readonly aborts = new AbortController();

  protected readonly current = computed((): DeviceProject | null => {
    const activeId = this.tabs.activeProjectId();
    const ordered = this.projects.ordered();
    const matched =
      activeId === null ? undefined : ordered.find((project) => project.id === activeId);
    // With no Local Project yet, a connected Remote device's Project is shown rather than nothing.
    return matched ?? this.projects.lastUsed() ?? ordered[0] ?? null;
  });

  protected readonly query = linkedSignal<ProjectId | undefined, string>({
    source: () => this.current()?.id,
    computation: () => '',
  });
  private previousTabPanels = new Map<PanelId, boolean>();

  protected readonly archivedOpen = linkedSignal<ProjectId | undefined, boolean>({
    source: () => this.current()?.id,
    computation: () => false,
  });

  /** Whether "Show more" revealed every Session; folds back when another Project is picked. */
  protected readonly showAll = linkedSignal<ProjectId | undefined, boolean>({
    source: () => this.current()?.id,
    computation: () => false,
  });

  private readonly selected = linkedSignal<ProjectId | undefined, ReadonlySet<SessionId>>({
    source: () => this.current()?.id,
    computation: () => new Set(),
  });
  private anchorId: SessionId | null = null;

  private readonly loadIds = computed(
    (): ReadonlyArray<ProjectId> =>
      this.projects
        .ordered()
        .map((project) => project.id)
        .sort(),
    {
      equal: (a, b) => a.length === b.length && a.every((id, index) => id === b[index]),
    },
  );

  private readonly sessionRevision = computed(() =>
    JSON.stringify([
      this.sessionsState.version() + this.tabs.sessionsVersion(),
      this.tabs
        .allTabs()
        .flatMap((tab) =>
          allTabPanels(tab).flatMap((panel) =>
            panel.spec._tag === 'Session' &&
            panel.spec.draft !== true &&
            panel.spec.sessionId !== undefined
              ? [
                  [
                    panel.spec.sessionId,
                    this.tabs.sessionStatus(panel.spec.sessionId)?.title ?? null,
                  ],
                ]
              : [],
          ),
        ),
    ]),
  );
  private readonly loaded = resource({
    params: () => {
      const ids = this.loadIds();
      return ids.length === 0 ? undefined : ids;
    },
    loader: async ({ params }) => {
      const exit = await this.runtime.run(
        listAllSessions(params, (id) => this.projects.deviceOf(id)),
      );
      if (exit._tag === 'Success') {
        for (const [projectId, projectExit] of exit.value) {
          if (projectExit._tag === 'Success') {
            this.sessionsState.remember(projectExit.value, projectId);
          }
        }
      }
      return exit;
    },
  });

  /** Silent per-Project refreshes (e.g. when a draft Tab becomes a kept Session), reset on full load. */
  private readonly refreshedSessions = linkedSignal<
    ReturnType<typeof this.loaded.value>,
    ReadonlyMap<ProjectId, RawSessionsLoad>
  >({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: () => new Map(),
  });

  private readonly rawByProject = computed((): ReadonlyMap<ProjectId, RawSessionsLoad> => {
    const map = new Map<ProjectId, RawSessionsLoad>();
    const ids = this.loadIds();
    const refreshed = this.refreshedSessions();
    if (this.loaded.isLoading() || !this.loaded.hasValue()) {
      for (const id of ids) {
        map.set(id, refreshed.get(id) ?? { status: 'loading' });
      }
      return map;
    }
    const exit = this.loaded.value();
    if (exit === undefined) {
      for (const id of ids) map.set(id, refreshed.get(id) ?? { status: 'loading' });
      return map;
    }
    if (exit._tag === 'Failure') {
      for (const id of ids) map.set(id, refreshed.get(id) ?? { status: 'failed' });
      return map;
    }
    for (const [projectId, projectExit] of exit.value) {
      map.set(
        projectId,
        refreshed.get(projectId) ??
          (projectExit._tag === 'Success'
            ? { status: 'loaded', raw: projectExit.value }
            : { status: 'failed' }),
      );
    }
    return map;
  });

  protected readonly sessions = computed((): SessionsLoad => {
    const project = this.current();
    if (project === null) return { status: 'loading' };
    const load = this.rawByProject().get(project.id);
    if (load === undefined || load.status === 'loading') return { status: 'loading' };
    if (load.status === 'failed') return { status: 'failed' };
    return { status: 'loaded', sessions: load.raw };
  });

  protected readonly customGroups = computed(
    (): ReadonlyArray<CustomGroup> => this.current()?.settings.customGroups ?? [],
  );

  protected readonly createGroupOpen = signal(false);
  protected readonly createGroupName = signal('');
  protected readonly creatingGroup = signal(false);
  private readonly createGroupMoveIds = signal<ReadonlyArray<SessionId>>([]);
  private readonly createGroupOpener = signal<HTMLElement | undefined>(undefined);
  private readonly createGroupInput = viewChild<ElementRef<HTMLInputElement>>('createGroupInput');

  constructor() {
    this.destroyRef.onDestroy(() => this.aborts.abort());
    this.registerShortcuts();
    effect((onCleanup) => {
      if (!this.createGroupOpen()) return;
      const opener = this.createGroupOpener();
      const release = this.keymap.pushModal({
        onEscape: () => this.closeCreateGroupDialog(),
        ...(opener === undefined ? {} : { opener }),
      });
      onCleanup(release);
    });
    effect(() => {
      if (!this.createGroupOpen()) return;
      const input = this.createGroupInput()?.nativeElement;
      if (input !== undefined) queueMicrotask(() => input.focus());
    });
    let seen = false;
    effect(() => {
      this.sessionRevision();
      if (!seen) {
        seen = true;
        return;
      }
      const ids = untracked(() => this.loadIds());
      if (ids.length > 0) untracked(() => void this.refreshProjects(ids));
    });
    effect(() => {
      if (!this.tabs.restored()) return;
      const projectState = this.projects.state();
      if (projectState.status !== 'loaded') return;
      const activeId = this.tabs.activeProjectId();
      const known =
        activeId !== null &&
        (this.tabs.projectDevice(activeId) !== undefined ||
          this.projects.ordered().some((p) => p.id === activeId));
      if (known) return;
      const fallback = this.projects.lastUsed() ?? this.projects.ordered()[0] ?? null;
      if (fallback !== null) {
        untracked(() => this.tabs.switchProject(fallback.id));
      }
    });
    effect(() => {
      const keptProjectIds = new Set<ProjectId>();
      const nextPanels = new Map<PanelId, boolean>();
      for (const project of this.tabs.workspace().projects) {
        for (const tab of project.tabs) {
          for (const panel of allTabPanels(tab)) {
            if (panel.spec._tag !== 'Session') continue;
            const isKept = panel.spec.draft !== true && panel.spec.sessionId !== undefined;
            nextPanels.set(panel.id, isKept);
            if (this.previousTabPanels.get(panel.id) === false && isKept) {
              keptProjectIds.add(project.projectId);
            }
          }
        }
      }
      this.previousTabPanels = nextPanels;
      if (keptProjectIds.size > 0) {
        untracked(() => void this.refreshProjects([...keptProjectIds]));
      }
    });
    void this.subscribeChanges();
    effect(() => {
      if (!this.settingsState.open()) {
        untracked(() => void this.loadGlobalSidebarGrouping());
      }
    });
    effect(() => {
      if (this.activeGroupingMode() === 'agent' && !this.agentsLoaded) {
        this.agentsLoaded = true;
        untracked(() => void this.loadAgentNames());
      }
    });
    effect(() => {
      const project = this.current();
      const mode = this.activeGroupingMode();
      if (project !== null && mode === 'worktree') {
        untracked(() => void this.loadProjectWorktrees(project));
      }
    });
  }

  private agentsLoaded = false;
  private readonly agentNames = signal<ReadonlyMap<string, string>>(new Map());
  private readonly worktreesByProject = signal<
    ReadonlyMap<string, ReadonlyArray<WorktreeInfo> | null>
  >(new Map());

  private readonly activeSummaries = computed(() => {
    const state = this.sessions();
    return state.status === 'loaded' ? listed(state.sessions) : [];
  });

  private readonly archivedSummaries = computed(() => {
    const state = this.sessions();
    return state.status === 'loaded' ? archived(state.sessions) : [];
  });

  private readonly loadedSessionsMap = computed(
    (): ReadonlyMap<
      SessionId,
      { readonly projectId: ProjectId; readonly session: SessionSummary }
    > => {
      const map = new Map<
        SessionId,
        { readonly projectId: ProjectId; readonly session: SessionSummary }
      >();
      for (const [projectId, load] of this.rawByProject()) {
        if (load.status !== 'loaded') continue;
        for (const session of load.raw) map.set(session.id, { projectId, session });
      }
      return map;
    },
  );

  /** Currently selected ids restricted to Sessions still present in the loaded layout. */
  protected readonly selectedIds = computed((): ReadonlySet<SessionId> => {
    const raw = this.selected();
    if (raw.size === 0) return new Set();
    const present = this.loadedSessionsMap();
    const valid = new Set<SessionId>();
    for (const id of raw) {
      if (present.has(id)) valid.add(id);
    }
    return valid;
  });

  protected readonly selectedAllArchived = computed(() => {
    const ids = this.selectedIds();
    if (ids.size === 0) return false;
    const loaded = this.loadedSessionsMap();
    for (const id of ids) {
      if (loaded.get(id)?.session.archivedAt === undefined) return false;
    }
    return true;
  });

  protected readonly activeGroupingMode = computed<SidebarGroupingMode>(
    () => this.current()?.settings.sidebarGrouping ?? this.globalSidebarGrouping(),
  );

  protected readonly collapsedGroups = computed<ReadonlySet<string>>(() => {
    if (this.query().trim() !== '') return new Set();
    const project = this.current();
    if (project === null) return new Set();
    return this.collapsedByProject().get(projectStorageKey(project)) ?? new Set();
  });

  protected toggleGroup(groupKey: string): void {
    const project = this.current();
    if (project === null) return;
    const key = projectStorageKey(project);
    const next = new Map(this.collapsedByProject());
    const currentSet = new Set(next.get(key) ?? []);
    if (currentSet.has(groupKey)) currentSet.delete(groupKey);
    else currentSet.add(groupKey);
    if (currentSet.size === 0) next.delete(key);
    else next.set(key, currentSet);
    this.collapsedByProject.set(next);
    saveCollapsedGroups(next);
  }

  protected async setProjectGrouping(mode: SidebarGroupingMode, close: () => void): Promise<void> {
    close();
    const project = this.current();
    if (project === null) return;
    if (project.settings.sidebarGrouping === mode) return;
    const exit = await this.runtime.run(
      setProjectSidebarGrouping(project.id, mode, project.device),
    );
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not change the Project settings.`);
  }

  protected openGroupingSettings(close: () => void): void {
    close();
    this.settingsState.show();
  }

  protected openCreateGroupDialog(
    moveSessionIds?: ReadonlyArray<SessionId>,
    closePopover?: () => void,
  ): void {
    closePopover?.();
    const active = this.document.activeElement;
    this.createGroupOpener.set(active instanceof HTMLElement ? active : undefined);
    this.createGroupMoveIds.set(moveSessionIds ?? []);
    this.createGroupName.set('');
    this.createGroupOpen.set(true);
  }

  protected closeCreateGroupDialog(): void {
    this.createGroupOpen.set(false);
    this.createGroupMoveIds.set([]);
    this.createGroupName.set('');
  }

  protected onCreateGroupStateChange(next: string): void {
    if (next === 'closed') this.closeCreateGroupDialog();
  }

  protected async submitCreateGroup(event: Event): Promise<void> {
    event.preventDefault();
    const project = this.current();
    const trimmed = this.createGroupName().trim();
    if (project === null || trimmed.length === 0 || this.creatingGroup()) return;
    this.creatingGroup.set(true);
    const moveIds = this.createGroupMoveIds();
    const exit = await this.runtime.run(
      createProjectCustomGroup(project.id, trimmed, project.device),
    );
    this.creatingGroup.set(false);
    if (exit._tag !== 'Success') {
      toast.error($localize`Could not create the Custom group.`);
      return;
    }
    this.projects.changed(exit.value.project);
    this.closeCreateGroupDialog();
    if (moveIds.length > 0) {
      await this.moveSessions(moveIds, exit.value.group.id, project);
    }
  }

  protected async renameCustomGroup(groupId: CustomGroupId, name: string): Promise<void> {
    const project = this.current();
    if (project === null) return;
    const exit = await this.runtime.run(
      renameProjectCustomGroup(project.id, groupId, name, project.device),
    );
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not rename the Custom group.`);
  }

  protected async reorderCustomGroups(groupIds: ReadonlyArray<CustomGroupId>): Promise<void> {
    const project = this.current();
    if (project === null) return;
    const exit = await this.runtime.run(
      reorderProjectCustomGroups(project.id, groupIds, project.device),
    );
    if (exit._tag === 'Success') this.projects.changed(exit.value);
    else toast.error($localize`Could not reorder Custom groups.`);
  }

  protected async deleteCustomGroup(groupId: CustomGroupId): Promise<void> {
    const project = this.current();
    if (project === null) return;
    const group = this.customGroups().find((g) => g.id === groupId);
    if (group === undefined) return;
    const load = this.sessions();
    const affectedCount =
      load.status === 'loaded'
        ? load.sessions.filter((s) => s.customGroupId === groupId).length
        : 0;
    const execute = async (): Promise<void> => {
      const exit = await this.runtime.run(
        deleteProjectCustomGroup(project.id, groupId, project.device),
      );
      if (exit._tag === 'Success') {
        this.projects.changed(exit.value);
        await this.refreshProjects([project.id]);
      } else {
        toast.error($localize`Could not delete the Custom group.`);
      }
    };
    if (affectedCount === 0) {
      await execute();
      return;
    }
    const active = this.document.activeElement;
    const opener = active instanceof HTMLElement ? active : undefined;
    this.sessionsState.requestConfirm({
      title: $localize`Delete group “${group.name}:groupName:”?`,
      description:
        affectedCount === 1
          ? $localize`1 Session will move to Ungrouped.`
          : $localize`${affectedCount}:count: Sessions will move to Ungrouped.`,
      confirmLabel: $localize`Delete`,
      destructive: true,
      ...(opener === undefined ? {} : { opener }),
      onConfirm: execute,
    });
  }

  protected async moveFromRow(row: SessionRow, customGroupId: CustomGroupId | null): Promise<void> {
    const project = this.current();
    if (project === null) return;
    const ids = this.targetsForRow(row).map((target) => target.id);
    await this.moveSessions(ids, customGroupId, project);
  }

  protected createGroupAndMoveFromRow(row: SessionRow): void {
    const ids = this.targetsForRow(row).map((target) => target.id);
    this.openCreateGroupDialog(ids);
  }

  private async moveSessions(
    sessionIds: ReadonlyArray<SessionId>,
    customGroupId: CustomGroupId | null,
    project: DeviceProject,
  ): Promise<void> {
    if (sessionIds.length === 0) return;
    const exit = await this.runtime.run(
      moveSessionsToGroup(sessionIds, customGroupId, project.device),
    );
    if (exit._tag === 'Success') {
      await this.refreshProjects([project.id]);
    } else {
      toast.error($localize`Could not move the Session to that group.`);
    }
  }

  private async loadGlobalSidebarGrouping(): Promise<void> {
    const exit = await this.runtime.run(getGlobalSidebarGrouping);
    if (exit._tag === 'Success') this.globalSidebarGrouping.set(exit.value);
  }

  private async loadAgentNames(): Promise<void> {
    const exit = await this.runtime.run(listAgents);
    if (exit._tag === 'Success') {
      this.agentNames.set(new Map(exit.value.map((agent) => [agent.id, agent.name])));
    }
  }

  private async loadProjectWorktrees(project: DeviceProject): Promise<void> {
    const key = projectStorageKey(project);
    const exit = await this.runtime.run(listProjectWorktrees(project.id, project.device));
    if (exit._tag !== 'Success') return;
    const value: ReadonlyArray<WorktreeInfo> | null =
      exit.value._tag === 'Available' ? exit.value.entries : null;
    this.worktreesByProject.update((prev) => {
      const next = new Map(prev);
      next.set(key, value);
      return next;
    });
  }

  private readonly currentWorktrees = computed<ReadonlyArray<WorktreeInfo> | null>(() => {
    const project = this.current();
    if (project === null) return null;
    const loaded = this.worktreesByProject().get(projectStorageKey(project));
    return loaded === undefined ? null : loaded;
  });

  /** Needs you first, then Pinned (or Blocked -> Error -> Pinned in Status mode), then capped rest grouped by active mode. */
  private readonly layout = computed(() => {
    const project = this.current();
    if (project === null) return { groups: [], hiddenCount: 0 };
    const now = Date.now();
    const rows = this.toRows(this.activeSummaries(), false, now);
    const mode = this.activeGroupingMode();
    const searching = this.query().trim() !== '';
    const expanded = this.showAll() || searching;

    if (mode === 'status') {
      const capped = capSessions(rows, {
        cap: SESSION_CAP,
        expanded,
        isPinned: (row) =>
          isAttentionStatus(row.status) ||
          row.pinned === true ||
          row.active ||
          row.status === 'working',
      });
      return {
        groups: groupByStatus(
          capped.visible,
          (row) => row.status,
          (row) => row.pinned === true,
        ),
        hiddenCount: capped.hiddenCount,
      };
    }

    const needsYou = rows.filter((row) => isAttentionStatus(row.status));
    const pinned = rows.filter((row) => !isAttentionStatus(row.status) && row.pinned === true);
    const rest = rows.filter((row) => !isAttentionStatus(row.status) && row.pinned !== true);
    const capped = capSessions(rest, {
      cap: SESSION_CAP,
      expanded,
      isPinned: (row) => row.active || row.status === 'working',
    });
    const bodyGroups = (() => {
      switch (mode) {
        case 'flat':
          return groupFlat(capped.visible);
        case 'agent':
          return groupByAgent(
            capped.visible,
            (row) => row.agentId,
            (row) => row.at,
            this.agentNames(),
          );
        case 'worktree':
          return groupByWorktree(
            capped.visible,
            (row) => row.cwd,
            (row) => row.at,
            this.currentWorktrees(),
            project.path,
          );
        case 'custom':
          return groupCustom(capped.visible, this.customGroups(), (row) => row.customGroupId);
        case 'time':
          return groupTodayEarlier(capped.visible, (row) => row.at, now);
      }
    })();
    const visibleBodyGroups = searching
      ? bodyGroups.filter((group) => group.items.length > 0)
      : bodyGroups;
    return {
      groups: [
        ...(needsYou.length > 0
          ? [{ key: 'needs-you', label: $localize`Needs you`, items: needsYou }]
          : []),
        ...(pinned.length > 0 ? [{ key: 'pinned', label: $localize`Pinned`, items: pinned }] : []),
        ...visibleBodyGroups,
      ],
      hiddenCount: capped.hiddenCount,
    };
  });

  protected readonly groups = computed(
    (): ReadonlyArray<SessionGroup<SessionRow>> => this.layout().groups,
  );
  protected readonly hiddenCount = computed(() => this.layout().hiddenCount);

  protected readonly archivedRows = computed((): ReadonlyArray<SessionRow> => {
    if (this.current() === null) return [];
    const now = Date.now();
    return this.toRows(this.archivedSummaries(), true, now);
  });

  /** Visible row ids in top-to-bottom order, used for Shift-click range selection. */
  private visibleIds(): ReadonlyArray<SessionId> {
    const active = this.groups().flatMap((group) => group.items.map((row) => row.id));
    const folded = this.archivedOpen() ? this.archivedRows().map((row) => row.id) : [];
    return [...active, ...folded];
  }

  private selectionProject(selected: ReadonlySet<SessionId>): ProjectId | null {
    const first = selected.values().next().value;
    return first === undefined ? null : (this.loadedSessionsMap().get(first)?.projectId ?? null);
  }

  private toRows(
    summaries: ReadonlyArray<SessionSummary>,
    isArchived: boolean,
    now: number,
  ): ReadonlyArray<DatedRow> {
    const query = this.query().trim().toLocaleLowerCase(this.locale);
    const active = this.tabs.highlighted();
    const selected = this.selectedIds();
    const activeTab = this.tabs.activeTab();
    const canSplitActive = activeTab === null || this.tabs.paneCount(activeTab) < MAX_PANES_PER_TAB;
    const project = this.current();
    const projectId = project?.id;
    const worktrees = this.currentWorktrees();
    const customGroupNames = new Map(this.customGroups().map((group) => [group.id, group.name]));
    const worktreeLabelOf = (cwd: string | undefined): string | null => {
      if (worktrees === null) return null;
      const effectiveCwd = cwd ?? project?.path;
      if (effectiveCwd === undefined) return null;
      const norm = normalizeWorktreePath(effectiveCwd);
      const entry = worktrees.find((w) => normalizeWorktreePath(w.path) === norm);
      if (entry !== undefined) return entry.branch ?? entry.folderName;
      return folderNameOf(effectiveCwd);
    };
    return summaries.flatMap((session): DatedRow[] => {
      const live = this.tabs.liveState(session.id);
      const resolved = displayTitle(session, live);
      const workers = projectId === undefined ? [] : this.workerRows(session, projectId);
      const matches = (title: string): boolean =>
        title.toLocaleLowerCase(this.locale).includes(query);
      const wtLabel = worktreeLabelOf(session.cwd);
      const customGroupName =
        session.customGroupId === undefined
          ? undefined
          : customGroupNames.get(session.customGroupId);
      if (
        query !== '' &&
        !matches(resolved.title) &&
        !someWorker(workers, (worker) => matches(worker.title)) &&
        !(wtLabel !== null && matches(wtLabel)) &&
        !(customGroupName !== undefined && matches(customGroupName))
      )
        return [];
      const workerActive = someWorker(workers, (worker) => worker.active);
      const status = isArchived ? ('idle' as const) : (live?.status ?? session.status);
      const activity = !isArchived ? (live?.activity ?? session.activity) : undefined;
      const blockedTarget = !isArchived
        ? (live?.blockedTarget ?? session.blockedTarget)
        : undefined;
      const errorSummary = status === 'error' ? live?.cantStartDetail : undefined;
      const hasDraft = live !== undefined ? live.hasDraft === true : session.hasDraft === true;
      const row: DatedRow = {
        id: session.id,
        agentId: session.agentId,
        ...(session.cwd === undefined ? {} : { cwd: session.cwd }),
        title: resolved.title,
        age: shortAge(session.lastActivityAt, now, this.locale),
        active: session.id === active || workerActive,
        untitled: resolved.untitled,
        ...(hasDraft ? { hasDraft: true } : {}),
        selected: selected.has(session.id),
        archived: isArchived,
        ...(session.pinned === true && !isArchived ? { pinned: true } : {}),
        canOpenInSplit: canSplitActive || this.tabs.isOpen(session.id),
        at: session.lastActivityAt,
        workers,
        workerActive,
        ...(session.workflow === undefined ? {} : { workflow: session.workflow }),
        ...(session.customGroupId === undefined ? {} : { customGroupId: session.customGroupId }),
        status,
        ...(activity === undefined ? {} : { activity }),
        ...(blockedTarget === undefined ? {} : { blockedTarget }),
        ...(errorSummary === undefined ? {} : { errorSummary }),
      };
      return [row];
    });
  }

  private workerRows(
    session: SessionSummary,
    projectId: ProjectId,
  ): ReadonlyArray<SidebarWorkerRow> {
    const saved = new Map<SessionId, SessionWorkerSummary[]>();
    for (const worker of session.workers ?? []) {
      const siblings = saved.get(worker.parentSessionId) ?? [];
      siblings.push(worker);
      saved.set(worker.parentSessionId, siblings);
    }
    const active = this.tabs.active()?.session;
    const seen = new Set([session.id]);
    const rows = (
      parentSessionId: SessionId,
      ancestors: ReadonlyArray<SessionId>,
    ): ReadonlyArray<SidebarWorkerRow> => {
      const path = [...ancestors, parentSessionId];
      const children = new Map(
        (saved.get(parentSessionId) ?? []).map((worker) => [worker.sessionId, worker]),
      );
      for (const worker of this.tabs.liveState(parentSessionId)?.workers ?? []) {
        const activity =
          worker.action !== undefined && worker.startedAt !== undefined
            ? {
                kind: worker.action.kind,
                target: worker.action.target,
                startedAt: worker.startedAt,
              }
            : undefined;
        children.set(worker.sessionId, {
          ...worker,
          parentSessionId,
          ...(children.get(worker.sessionId)?.role === undefined
            ? {}
            : { role: children.get(worker.sessionId)?.role }),
          ...(activity === undefined ? {} : { activity }),
        });
      }
      const result: SidebarWorkerRow[] = [];
      for (const worker of children.values()) {
        if (seen.has(worker.sessionId)) continue;
        seen.add(worker.sessionId);
        const workerLive = this.tabs.liveState(worker.sessionId);
        const activity = workerLive?.activity ?? worker.activity;
        const blockedTarget = workerLive?.blockedTarget ?? worker.blockedTarget;
        const errorSummary =
          workerLive?.status === 'error' ? workerLive.cantStartDetail : undefined;
        result.push({
          id: worker.sessionId,
          ancestors: path,
          canOpenInSplit: this.tabs.canOpenWorkerInSplit(worker.sessionId, projectId, path),
          title: worker.title,
          status: workerStatus(worker.state),
          needsPermission: worker.state === 'requiresAction',
          running: worker.state === 'running',
          ...(worker.role === undefined ? {} : { role: roleLabel(worker.role) }),
          ...(activity === undefined ? {} : { activity }),
          ...(blockedTarget === undefined ? {} : { blockedTarget }),
          ...(errorSummary === undefined ? {} : { errorSummary }),
          active: worker.sessionId === active,
          workers: rows(worker.sessionId, path),
        });
      }
      result.sort((a, b) => {
        const rank = (w: SidebarWorkerRow): number => {
          if (w.needsPermission) return 0;
          if (w.running === true) return 1;
          if (someWorker(w.workers, (child) => child.needsPermission || child.running === true)) {
            return 2;
          }
          return 3;
        };
        return rank(a) - rank(b);
      });
      return result;
    };
    return rows(session.id, []);
  }

  private registerShortcuts(): void {
    const destroyRef = this.destroyRef;
    this.keymap.register({
      binding: { mod: true, key: 'k' },
      when: () => this.current() !== null,
      run: () => this.focusSearch(),
      destroyRef,
    });

    this.keymap.register({
      binding: { mod: true, key: 'a' },
      when: () => this.isSidebarListFocused(),
      run: () => this.selectAllFocusedProject(),
      destroyRef,
    });

    this.keymap.registerEscape({
      layer: 'rename',
      when: () => this.isSearchFocused(),
      run: () => this.leaveSearch(),
      destroyRef,
    });

    this.keymap.registerEscape({
      layer: 'selection',
      when: () => this.selectedIds().size > 0,
      run: () => this.clearSelection(),
      destroyRef,
    });
  }

  private isSearchFocused(): boolean {
    const input = this.sessionSearchInput()?.nativeElement;
    return input !== undefined && this.document.activeElement === input;
  }

  private isSidebarListFocused(): boolean {
    const active = this.document.activeElement;
    if (!(active instanceof HTMLElement) || isTextInputTarget(active)) return false;
    return active.closest('app-session-list') !== null;
  }

  private selectAllFocusedProject(): void {
    const visible = this.visibleIds();
    if (visible.length === 0) return;
    this.selected.set(new Set(visible));
    this.anchorId = visible[0] ?? null;
  }

  /** Mod+K: focus the search field, selecting what is typed; a second press hands focus back. */
  private focusSearch(): void {
    const input = this.sessionSearchInput()?.nativeElement;
    if (input === undefined) return;
    if (this.document.activeElement === input) {
      this.leaveSearch();
      return;
    }
    input.focus();
    input.select();
  }

  /** Esc in the search field: clear it, then give focus back to the open Session's row. */
  private leaveSearch(): void {
    if (this.query() !== '') this.query.set('');
    else this.sessionSearchInput()?.nativeElement.blur();
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  protected toggleSelect(id: SessionId, projectId: ProjectId): void {
    this.handleSelectionClick({ id, ctrlKey: true, metaKey: false, shiftKey: false }, projectId);
  }

  protected extendSelection(
    range: { readonly from: SessionId; readonly to: SessionId },
    projectId: ProjectId,
  ): void {
    const selected = this.selectedIds();
    const currentProject = this.selectionProject(selected);
    const sameProject = currentProject === null || currentProject === projectId;
    const visible = this.visibleIds();
    if (
      !sameProject ||
      selected.size === 0 ||
      this.anchorId === null ||
      !visible.includes(this.anchorId)
    ) {
      this.anchorId = range.from;
    }
    const a = visible.indexOf(this.anchorId);
    const b = visible.indexOf(range.to);
    if (a !== -1 && b !== -1) {
      const [start, end] = a <= b ? [a, b] : [b, a];
      this.selected.set(new Set(visible.slice(start, end + 1)));
    }
  }

  protected togglePinFromRow(row: SessionRow): void {
    void this.sessionsState.setPinned(row.id, row.pinned !== true, row.title);
  }

  protected archiveFromDelete(row: SessionRow): void {
    const selected = this.selectedIds();
    const loaded = this.loadedSessionsMap();
    if (selected.size > 0 && row.selected) {
      const targets: SessionTarget[] = [];
      for (const id of selected) {
        const entry = loaded.get(id);
        if (entry !== undefined && entry.session.archivedAt === undefined) {
          targets.push({ id, title: sessionTitle(entry.session.title) });
        }
      }
      if (targets.length === 0) return;
      this.clearSelection();
      void this.sessionsState.archive(targets);
      return;
    }
    if (row.archived) return;
    this.clearSelection();
    void this.sessionsState.archive([{ id: row.id, title: row.title }]);
  }

  protected onRowClick(event: RowClickEvent): void {
    if (this.handleSelectionClick(event, this.current()?.id ?? null)) return;
    this.openSession(event.id);
  }

  private handleSelectionClick(event: RowClickEvent, projectId: ProjectId | null): boolean {
    const selected = this.selectedIds();
    const currentProject = this.selectionProject(selected);
    const sameProject = currentProject === null || currentProject === projectId;
    if (event.shiftKey) {
      const visible = this.visibleIds();
      const startId =
        sameProject && this.anchorId !== null && visible.includes(this.anchorId)
          ? this.anchorId
          : event.id;
      const a = visible.indexOf(startId);
      const b = visible.indexOf(event.id);
      if (a !== -1 && b !== -1) {
        const [from, to] = a <= b ? [a, b] : [b, a];
        this.selected.set(new Set(visible.slice(from, to + 1)));
      }
      if (!sameProject) this.anchorId = event.id;
      return true;
    }
    if (event.ctrlKey || event.metaKey) {
      // Multi-select is scoped to one Project (spec 7.3); switching Projects starts a fresh selection.
      if (!sameProject) {
        this.selected.set(new Set([event.id]));
        this.anchorId = event.id;
        return true;
      }
      const next = new Set(selected);
      if (next.has(event.id)) {
        next.delete(event.id);
      } else {
        next.add(event.id);
        this.anchorId = event.id;
      }
      this.selected.set(next);
      return true;
    }
    this.clearSelection();
    this.anchorId = event.id;
    return false;
  }

  protected toggleArchived(): void {
    this.archivedOpen.update((open) => !open);
  }

  private toOpenSession(id: SessionId): OpenSession | null {
    const entry = this.loadedSessionsMap().get(id);
    if (entry === undefined) return null;
    const device = this.projects.deviceOf(entry.projectId);
    return {
      id,
      ...(device === undefined ? {} : { device }),
      projectId: entry.projectId,
      title: titleOf(entry.session.title),
      status: entry.session.status,
      ...(entry.session.activity === undefined ? {} : { activity: entry.session.activity }),
      ...(entry.session.blockedTarget === undefined
        ? {}
        : { blockedTarget: entry.session.blockedTarget }),
    };
  }

  protected openSession(id: SessionId): void {
    const session = this.toOpenSession(id);
    if (session !== null) this.tabs.open(session);
  }

  protected openSidebarWorker(worker: SidebarWorkerRow, projectId: ProjectId, split = false): void {
    this.clearSelection();
    const device = this.projects.deviceOf(projectId);
    const status = worker.needsPermission
      ? ('blocked' as const)
      : worker.running === true
        ? ('working' as const)
        : ('idle' as const);
    const session: OpenSession = {
      id: worker.id,
      projectId,
      title: worker.title,
      ...(device === undefined ? {} : { device }),
      status,
      ...(worker.activity === undefined ? {} : { activity: worker.activity }),
      ...(worker.blockedTarget === undefined ? {} : { blockedTarget: worker.blockedTarget }),
    };
    if (split) this.tabs.openWorkerInSplit(session, worker.ancestors);
    else this.tabs.openWorkerFromPanel(session, worker.ancestors);
  }

  protected openSessionInSplit(id: SessionId): void {
    const session = this.toOpenSession(id);
    if (session !== null) this.tabs.openSessionInSplit(session);
  }

  protected async renameSession(id: SessionId, title: string): Promise<void> {
    if (await this.sessionsState.rename(id, title)) {
      const ids = this.loadIds();
      if (ids.length > 0) void this.refreshProjects(ids);
    }
  }

  /** Follows the Session changes of the Local device and of every connected Remote device. */
  private async subscribeChanges(): Promise<void> {
    this.devices.forEachOnline((device, signal) => {
      void this.followChanges(device, signal);
    }, this.injector);
    await this.followChanges(undefined, this.aborts.signal);
  }

  private async followChanges(device: DeviceId | undefined, signal: AbortSignal): Promise<void> {
    await this.runtime.run(
      Stream.unwrap(sessionChanges).pipe(
        Stream.runForEach((change) =>
          Effect.sync(() => {
            this.applyChange(change);
          }),
        ),
        onDevice(device),
        Effect.retry(Schedule.spaced('500 millis')),
      ),
      { signal },
    );
  }

  private applyChange(change: SessionChange): void {
    const currentLoad = this.rawByProject().get(change.projectId);
    if (currentLoad?.status !== 'loaded') return;
    const index = currentLoad.raw.findIndex((s) => s.id === change.sessionId);
    if (index === -1) {
      if (change.state.parentSessionId === undefined && change.state.runningTurn !== undefined) {
        void this.refreshProjects([change.projectId]);
      }
      return;
    }
    const nextRaw = currentLoad.raw.map((existing, i): SessionSummary => {
      if (i !== index) return existing;
      const startedTurn =
        change.state.runningTurn !== undefined &&
        existing.status !== 'working' &&
        change.state.status === 'working';
      const {
        activity: _prevActivity,
        blockedTarget: _prevBlockedTarget,
        hasDraft: _prevHasDraft,
        ...base
      } = existing;
      return {
        ...base,
        title: change.state.title,
        status: existing.archivedAt !== undefined ? 'idle' : change.state.status,
        ...(change.state.activity === undefined ? {} : { activity: change.state.activity }),
        ...(change.state.blockedTarget === undefined
          ? {}
          : { blockedTarget: change.state.blockedTarget }),
        ...(change.state.hasDraft === true ? { hasDraft: true } : {}),
        ...(startedTurn ? { lastActivityAt: Math.max(existing.lastActivityAt, Date.now()) } : {}),
      };
    });
    this.sessionsState.remember(nextRaw, change.projectId);
    this.refreshedSessions.update((current) => {
      const next = new Map(current);
      next.set(change.projectId, { status: 'loaded', raw: nextRaw });
      return next;
    });
  }

  private async refreshProjects(projectIds: ReadonlyArray<ProjectId>): Promise<void> {
    const exit = await this.runtime.run(
      listAllSessions(projectIds, (id) => this.projects.deviceOf(id)),
      {
        signal: this.aborts.signal,
      },
    );
    if (this.aborts.signal.aborted || exit._tag !== 'Success') return;
    this.refreshedSessions.update((current) => {
      const next = new Map(current);
      for (const [projectId, projectExit] of exit.value) {
        if (projectExit._tag === 'Success') {
          this.sessionsState.remember(projectExit.value, projectId);
          next.set(projectId, { status: 'loaded', raw: projectExit.value });
        }
      }
      return next;
    });
  }

  private targetsForRow(row: SessionRow): ReadonlyArray<SessionTarget> {
    const selected = this.selectedIds();
    if (selected.size > 1 && row.selected) {
      const loaded = this.loadedSessionsMap();
      const targets: SessionTarget[] = [];
      for (const id of selected) {
        const entry = loaded.get(id);
        if (entry !== undefined) {
          targets.push({ id, title: sessionTitle(entry.session.title) });
        }
      }
      return targets.length > 0 ? targets : [{ id: row.id, title: row.title }];
    }
    return [{ id: row.id, title: row.title }];
  }

  protected archiveFromRow(row: SessionRow): void {
    const targets = this.targetsForRow(row);
    this.clearSelection();
    void this.sessionsState.archive(targets);
  }

  protected unarchiveFromRow(row: SessionRow): void {
    const targets = this.targetsForRow(row);
    this.clearSelection();
    void this.sessionsState.unarchive(targets);
  }

  protected deleteFromRow(row: SessionRow): void {
    const targets = this.targetsForRow(row);
    this.clearSelection();
    void this.sessionsState.delete(targets);
  }

  private rawForProject(projectId?: ProjectId): ReadonlyArray<SessionSummary> {
    if (projectId === undefined) {
      const state = this.sessions();
      return state.status === 'loaded' ? state.sessions : [];
    }
    const load = this.rawByProject().get(projectId);
    return load !== undefined && load.status === 'loaded' ? load.raw : [];
  }

  protected unarchiveAllArchived(projectId?: ProjectId): void {
    const targets = archived(this.rawForProject(projectId)).map((s) => ({
      id: s.id,
      title: sessionTitle(s.title),
    }));
    this.clearSelection();
    void this.sessionsState.unarchive(targets);
  }

  protected deleteAllArchived(projectId?: ProjectId): void {
    const targets = archived(this.rawForProject(projectId)).map((s) => ({
      id: s.id,
      title: sessionTitle(s.title),
    }));
    this.clearSelection();
    void this.sessionsState.delete(targets);
  }

  protected async addProject(device?: DeviceId): Promise<void> {
    const project = await this.projects.add(device);
    if (project !== null) this.tabs.switchProject(project.id);
  }
}
