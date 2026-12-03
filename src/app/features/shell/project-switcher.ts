import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ActivityMark } from '@ui/activity-mark';
import { HlmContextMenuImports } from '@ui/context-menu';
import { HlmDropdownMenuImports } from '@ui/dropdown-menu';
import { HlmInputImports } from '@ui/input';
import { HlmKbdImports } from '@ui/kbd';
import { HlmTooltipImports } from '@ui/tooltip';
import type { DeviceId } from '../../../shared/devices/devices.rpc';
import type { Project, ProjectId } from '../../../shared/projects/projects.rpc';
import {
  isAttentionStatus,
  maxSessionStatus,
  type SessionStatus,
} from '../../../shared/sessions/sessions.rpc';
import { Keymap } from '../../core/keymap';
import { RemoteDevices } from '../../core/remote-devices';
import { Tabs } from '../../core/tabs';
import { firstGrapheme } from '../../core/text-initials';
import { type DeviceProject, ProjectsState } from './projects-state';
import { listed, sessionTitle } from './session-groups';
import { SessionsState, type SessionTarget } from './sessions-state';
import { SettingsState } from './settings-state';
import { wireEditorFocus } from './sidebar-keys';

/**
 * Compact topbar Project selector with inline rename, grouped Local/Remote switcher dropdown,
 * attention indicators, and Project context menu.
 */
@Component({
  selector: 'app-project-switcher',
  imports: [
    ActivityMark,
    HlmContextMenuImports,
    HlmDropdownMenuImports,
    HlmInputImports,
    HlmKbdImports,
    HlmTooltipImports,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 items-center' },
  template: `
    @switch (projects.state().status) {
      @case ('loading') {
        <p class="text-muted-foreground px-2 py-1 text-xs" i18n>Loading…</p>
      }
      @case ('failed') {
        <p class="text-destructive px-2 py-1 text-xs" data-testid="projects-failed" i18n>
          Could not load Projects.
        </p>
      }
    }
    @if (current(); as project) {
      @if (renamingProject() === project.id) {
        <input
          #renameInput
          hlmInput
          data-testid="project-rename-input"
          class="h-8 w-44 px-2 text-sm font-medium"
          aria-label="Project name"
          i18n-aria-label
          [value]="renameDraft()"
          (input)="renameDraft.set($any($event.target).value)"
          (keydown.enter)="$event.preventDefault(); commitRename(project, true)"
          (blur)="commitRename(project, false)"
        />
      } @else {
        <button
          #switcherTrigger
          type="button"
          data-testid="current-project"
          class="hover:bg-sidebar-accent focus-visible:ring-ring flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-xl px-2 text-left outline-none focus-visible:ring-2"
          [hlmTooltip]="switcherTip"
          position="bottom"
          [hlmDropdownMenuTrigger]="switcher"
          [hlmContextMenuTrigger]="projectMenu"
        >
          <span
            class="bg-sidebar-accent text-sidebar-accent-foreground flex size-5 shrink-0 items-center justify-center rounded-md text-xs font-medium uppercase"
            aria-hidden="true"
            >{{ projectInitial(project.name) }}</span
          >
          <span class="truncate text-sm font-medium">{{ project.name }}</span>
          @if (deviceName(project); as device) {
            <span
              class="text-muted-foreground flex max-w-24 min-w-0 items-center gap-1 text-xs"
              data-testid="project-device"
            >
              <span aria-hidden="true" class="bg-online size-1.5 shrink-0 rounded-full"></span>
              <span class="truncate">{{ device }}</span>
            </span>
          } @else if (project.folderMissing) {
            <span class="text-destructive shrink-0 text-xs" i18n>Folder missing</span>
          }
          @if (otherProjectAttention()) {
            <span
              data-testid="other-project-attention"
              class="bg-foreground size-1.5 shrink-0 rounded-full"
              role="img"
              aria-label="Another Project needs attention"
              i18n-aria-label
            ></span>
          }
          <svg
            class="text-muted-foreground size-3.5 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      }
    }

    <ng-template #switcher>
      <hlm-dropdown-menu class="w-72" data-testid="project-menu">
        @for (group of projectGroups(); track group.device ?? 'local') {
          @if (projects.hasRemote()) {
            <div
              class="text-muted-foreground flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs font-medium"
              data-testid="project-group"
            >
              @if (group.device !== undefined) {
                <span
                  aria-hidden="true"
                  class="bg-online size-1.5 shrink-0 rounded-full"
                  data-testid="project-group-online"
                ></span>
              }
              @if (group.name; as name) {
                <span class="truncate" data-testid="project-group-name">{{ name }}</span>
              } @else {
                <span class="truncate" data-testid="project-group-name" i18n>This Device</span>
              }
              @if (groupNeedsYou(group.projects)) {
                <span
                  data-testid="project-group-attention"
                  class="bg-foreground ml-auto size-1.5 shrink-0 rounded-full"
                  role="img"
                  aria-label="Needs you"
                  i18n-aria-label
                ></span>
              }
            </div>
            @if (group.status === 'loading') {
              <p class="text-muted-foreground px-2 py-1 text-xs" i18n>Loading…</p>
            } @else if (group.status === 'failed') {
              <p class="text-destructive px-2 py-1 text-xs" data-testid="project-group-failed" i18n>
                Could not load its Projects.
              </p>
            }
          }
          @for (project of group.projects; track project.id) {
            <button
              type="button"
              hlmDropdownMenuItem
              data-testid="project-option"
              class="h-auto gap-2.5 py-1.5"
              (triggered)="pick(project.id)"
            >
              <span
                class="flex size-[26px] shrink-0 items-center justify-center rounded-md text-xs font-semibold uppercase"
                [class]="
                  project.id === current()?.id
                    ? 'bg-sidebar-primary text-sidebar-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                "
                aria-hidden="true"
                >{{ projectInitial(project.name) }}</span
              >
              <span class="flex min-w-0 flex-1 flex-col leading-tight">
                <span class="truncate font-medium" data-testid="project-option-name">{{
                  project.name
                }}</span>
                <span
                  class="text-muted-foreground truncate font-mono text-xs"
                  data-testid="project-option-path"
                  >{{ project.path }}</span
                >
              </span>
              @let status = projectStatus(project.id);
              @if (status !== 'idle') {
                <span class="shrink-0">
                  <app-activity-mark [kind]="status" />
                </span>
              }
              @if (project.folderMissing) {
                <svg
                  class="text-destructive size-3.5 shrink-0"
                  data-testid="folder-missing"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  role="img"
                  aria-label="Folder missing"
                  i18n-aria-label
                >
                  <path
                    d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2zM9.5 10.5l5 5M14.5 10.5l-5 5"
                  />
                </svg>
              }
              <svg
                class="size-3.5 shrink-0"
                [style.visibility]="project.id === current()?.id ? 'visible' : 'hidden'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M20 6 9 17l-5-5" />
              </svg>
            </button>
          }
        }
        <hlm-dropdown-menu-separator />
        <button
          type="button"
          hlmDropdownMenuItem
          data-testid="add-project"
          (triggered)="addProject()"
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
          <span i18n>Add Project…</span>
        </button>
        @for (device of devices.online(); track device.id) {
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="add-project-remote"
            (triggered)="addProject(device.id)"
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
            <span class="truncate" i18n>Add Project on {{ device.name }}…</span>
          </button>
        }
        @if (current(); as project) {
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="switcher-project-settings"
            (triggered)="settings.showProject(project.id)"
            i18n
          >
            Project settings
          </button>
        }
      </hlm-dropdown-menu>
    </ng-template>

    <ng-template #projectMenu>
      @if (current(); as project) {
        <hlm-dropdown-menu class="w-52" data-testid="project-context-menu">
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="project-menu-new-session"
            (triggered)="newSession(project.id)"
            i18n
          >
            New Session
          </button>
          @if (project.folderMissing) {
            <button
              type="button"
              hlmDropdownMenuItem
              data-testid="project-menu-locate"
              (triggered)="locateProject(project.id)"
              i18n
            >
              Locate folder…
            </button>
          }
          <hlm-dropdown-menu-separator />
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="project-menu-rename"
            (triggered)="startRename(project)"
            i18n
          >
            Rename
          </button>
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="project-menu-settings"
            (triggered)="settings.showProject(project.id)"
            i18n
          >
            Project settings
          </button>
          <hlm-dropdown-menu-separator />
          <button
            type="button"
            hlmDropdownMenuItem
            data-testid="project-menu-archive-all"
            [disabled]="unarchivedTargets().length === 0"
            (triggered)="archiveAllProject()"
            i18n
          >
            Archive all (<span class="tabular-nums">{{ unarchivedTargets().length }}</span
            >)
          </button>
          <button
            type="button"
            hlmDropdownMenuItem
            variant="destructive"
            data-testid="project-menu-delete-all"
            [disabled]="allTargets().length === 0"
            (triggered)="deleteAllProject()"
            i18n
          >
            Delete all (<span class="tabular-nums">{{ allTargets().length }}</span
            >)…
          </button>
          <button
            type="button"
            hlmDropdownMenuItem
            variant="destructive"
            data-testid="project-menu-remove"
            (triggered)="removeProject(project)"
            i18n
          >
            Remove Project
          </button>
        </hlm-dropdown-menu>
      }
    </ng-template>

    <ng-template #switcherTip>
      <div class="flex flex-col gap-0.5">
        <span class="inline-flex items-center gap-1.5">
          <span i18n>Switch Project</span>
          <kbd hlmKbd class="font-mono font-normal">{{
            keymap.format({ mod: true, key: 'p' })
          }}</kbd>
        </span>
        @if (current(); as project) {
          @if (deviceName(project); as device) {
            <span class="text-muted-foreground font-mono text-xs"
              >{{ device }} · {{ project.path }}</span
            >
          } @else {
            <span class="text-muted-foreground font-mono text-xs">{{ project.path }}</span>
          }
        }
      </div>
    </ng-template>
  `,
})
export class AppProjectSwitcher {
  private readonly destroyRef = inject(DestroyRef);
  protected readonly keymap = inject(Keymap);
  protected readonly tabs = inject(Tabs);
  protected readonly settings = inject(SettingsState);
  protected readonly projects = inject(ProjectsState);
  private readonly sessionsState = inject(SessionsState);
  protected readonly devices = inject(RemoteDevices);

  private readonly renameInput = viewChild<ElementRef<HTMLInputElement>>('renameInput');
  private readonly switcherTrigger = viewChild<ElementRef<HTMLButtonElement>>('switcherTrigger');
  private readonly pendingSwitcherFocus = signal(false);

  protected readonly projectGroups = computed(() => this.projects.groups());
  protected readonly renamingProject = signal<ProjectId | null>(null);
  protected readonly renameDraft = signal('');
  private renamingDone = false;

  protected readonly current = computed((): DeviceProject | null => {
    const activeId = this.tabs.activeProjectId();
    const ordered = this.projects.ordered();
    const matched =
      activeId === null ? undefined : ordered.find((project) => project.id === activeId);
    return matched ?? this.projects.lastUsed() ?? ordered[0] ?? null;
  });

  protected readonly otherProjectAttention = computed(() => {
    const currentId = this.current()?.id;
    return this.projects.ordered().some((project) => {
      if (project.id === currentId) return false;
      const raw = this.sessionsState.sessionsFor(project.id);
      return raw !== undefined && listed(raw).some((session) => isAttentionStatus(session.status));
    });
  });

  protected readonly unarchivedTargets = computed((): ReadonlyArray<SessionTarget> => {
    const project = this.current();
    if (project === null) return [];
    const raw = this.sessionsState.sessionsFor(project.id) ?? [];
    return listed(raw).map((s) => ({ id: s.id, title: sessionTitle(s.title) }));
  });

  protected readonly allTargets = computed((): ReadonlyArray<SessionTarget> => {
    const project = this.current();
    if (project === null) return [];
    const raw = this.sessionsState.sessionsFor(project.id) ?? [];
    return raw.map((s) => ({ id: s.id, title: sessionTitle(s.title) }));
  });

  constructor() {
    wireEditorFocus(this.renameInput);
    effect(() => {
      if (!this.pendingSwitcherFocus() || this.renamingProject() !== null) return;
      const trigger = this.switcherTrigger()?.nativeElement;
      if (trigger !== undefined) {
        untracked(() => this.pendingSwitcherFocus.set(false));
        trigger.focus({ preventScroll: true });
      }
    });
    this.keymap.register({
      binding: { mod: true, key: 'p' },
      when: () => this.current() !== null,
      run: () => this.switcherTrigger()?.nativeElement.click(),
      destroyRef: this.destroyRef,
    });
    this.keymap.registerEscape({
      layer: 'rename',
      when: () => this.renamingProject() !== null,
      run: () => this.cancelRename(true),
      destroyRef: this.destroyRef,
    });
  }

  protected deviceName(project: DeviceProject): string | null {
    return project.device === undefined ? null : (this.devices.nameOf(project.device) ?? null);
  }

  protected groupNeedsYou(projects: ReadonlyArray<DeviceProject>): boolean {
    return projects.some((project) => isAttentionStatus(this.projectStatus(project.id)));
  }

  protected projectStatus(projectId: ProjectId): SessionStatus {
    const raw = this.sessionsState.sessionsFor(projectId);
    if (raw === undefined) return 'idle';
    return maxSessionStatus(listed(raw).map((session) => session.status));
  }

  protected newSession(projectId: ProjectId): void {
    this.tabs.startDraft(projectId, this.projects.deviceOf(projectId));
  }

  protected pick(id: ProjectId): void {
    this.tabs.switchProject(id);
  }

  protected async addProject(device?: DeviceId): Promise<void> {
    const project = await this.projects.add(device);
    if (project !== null) this.pick(project.id);
  }

  protected locateProject(id: ProjectId): void {
    void this.projects.locate(id);
  }

  protected startRename(project: Project): void {
    this.renamingDone = false;
    this.renameDraft.set(project.name);
    this.renamingProject.set(project.id);
  }

  protected cancelRename(restoreFocus = false): void {
    this.renamingDone = true;
    this.renamingProject.set(null);
    if (restoreFocus) this.pendingSwitcherFocus.set(true);
  }

  protected async commitRename(project: Project, restoreFocus = false): Promise<void> {
    if (this.renamingDone || this.renamingProject() !== project.id) return;
    this.renamingDone = true;
    const next = this.renameDraft();
    this.renamingProject.set(null);
    if (restoreFocus) this.pendingSwitcherFocus.set(true);
    await this.projects.rename(project.id, next);
  }

  protected archiveAllProject(): void {
    void this.sessionsState.archive(this.unarchivedTargets());
  }

  protected deleteAllProject(): void {
    void this.sessionsState.delete(this.allTargets());
  }

  protected projectInitial(name: string): string {
    return firstGrapheme(name);
  }

  protected removeProject(project: Project): void {
    const ids = (this.sessionsState.sessionsFor(project.id) ?? []).map((s) => s.id);
    void this.sessionsState.removeProject(project, ids);
  }
}
