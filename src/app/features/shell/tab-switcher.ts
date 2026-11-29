import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  inject,
  signal,
} from '@angular/core';
import { ActivityMark } from '@ui/activity-mark';
import { HlmBadgeImports } from '@ui/badge';
import { HlmKbdImports } from '@ui/kbd';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import { maxSessionStatus, type SessionStatus } from '../../../shared/sessions/sessions.rpc';
import type {
  PaneId,
  PaneLayout,
  PaneNode,
  TabId,
  WorkspaceTab,
} from '../../../shared/tabs/tabs.rpc';
import { Keymap } from '../../core/keymap';
import { Tabs } from '../../core/tabs';
import { ProjectsState } from './projects-state';
import { listed } from './session-groups';
import { SessionsState } from './sessions-state';

/**
 * Windows `Alt+Tab`-style MRU Tab & Project switcher overlay driven by `Ctrl+Tab` / `Ctrl+Shift+Tab`:
 * lets users switch Tabs within a Project (`Tab` / `←` `→`) or jump across Projects
 * (`↑` `↓`, `[` `]`, `1`–`9`, or pill click), commits on `Ctrl` release or click, and cancels on `Esc`.
 */
@Component({
  selector: 'app-tab-switcher',
  imports: [ActivityMark, HlmBadgeImports, HlmKbdImports, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div
        class="bg-background/45 fixed inset-0 z-50 flex items-center justify-center p-6 backdrop-blur-xs"
        data-testid="tab-switcher-backdrop"
        (click)="cancel()"
      >
        <div
          role="listbox"
          aria-label="Switch Tab"
          i18n-aria-label
          data-testid="tab-switcher"
          class="bg-popover/90 border-border text-popover-foreground flex max-w-4xl flex-col gap-3 rounded-2xl border p-4 shadow-xl backdrop-blur-xl"
          (click)="$event.stopPropagation()"
        >
          @if (orderedProjects().length > 1) {
            <div
              role="tablist"
              aria-label="Projects"
              i18n-aria-label
              data-testid="tab-switcher-projects"
              class="border-border/60 flex flex-wrap items-center justify-center gap-1.5 border-b pb-2.5"
            >
              @for (
                project of orderedProjects();
                track (project.device ?? 'local') + ':' + project.id;
                let i = $index
              ) {
                @let activeProj = project.id === previewProjectId();
                @let status = projectStatus(project.id);
                <button
                  type="button"
                  role="tab"
                  data-testid="tab-switcher-project"
                  [attr.data-project-id]="project.id"
                  [attr.aria-selected]="activeProj"
                  class="focus-visible:ring-ring flex h-7 max-w-44 items-center gap-1.5 rounded-lg border px-2 text-xs transition-colors outline-none focus-visible:ring-2"
                  [class]="
                    activeProj
                      ? 'border-ring bg-accent text-foreground font-medium'
                      : 'border-border/60 bg-card/60 text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                  "
                  (mouseenter)="previewProject(project.id)"
                  (click)="pickProject(project.id)"
                >
                  @if (i < 9) {
                    <span class="text-muted-foreground font-mono text-[10px] tabular-nums">{{
                      i + 1
                    }}</span>
                  }
                  <span class="truncate">{{ project.name }}</span>
                  @if (status !== 'idle') {
                    <span class="shrink-0">
                      <app-activity-mark [kind]="status" />
                    </span>
                  }
                </button>
              }
            </div>
          }

          <div class="flex flex-wrap items-stretch justify-center gap-3">
            @for (tab of items(); track tab.id; let i = $index) {
              @let title = tabs.tabTitle(tab);
              @let activity = tabs.tabActivity(tab);
              @let overlay = tabs.tabOverlay(tab.id);
              @let selected = i === selectedIndex();
              <button
                type="button"
                role="option"
                data-testid="tab-switcher-card"
                [attr.data-tab-id]="tab.id"
                [attr.aria-selected]="selected"
                class="flex w-52 flex-col gap-2 rounded-xl border p-2.5 text-left transition-all outline-none"
                [class]="
                  selected
                    ? 'border-ring bg-accent/70 ring-ring/40 ring-2'
                    : 'border-border/60 bg-card/60 hover:bg-accent/40'
                "
                (mouseenter)="selectedIndex.set(i)"
                (click)="pick(tab.id)"
              >
                <div class="flex min-w-0 items-center gap-1.5">
                  @if (activity !== null) {
                    <span class="shrink-0">
                      <app-activity-mark [kind]="activity" />
                    </span>
                  }
                  <span
                    class="min-w-0 flex-1 truncate text-xs font-medium"
                    [class.text-muted-foreground]="title.untitled"
                    data-testid="tab-switcher-title"
                  >
                    {{ title.label }}
                  </span>
                  @if (overlay; as ov) {
                    <span
                      hlmBadge
                      variant="secondary"
                      class="h-4 shrink-0 px-1.5 text-[10px]"
                      data-testid="tab-switcher-overlay-badge"
                    >
                      @if (ov.kind === 'Changes') {
                        <ng-container i18n>Changes</ng-container>
                      } @else {
                        <ng-container i18n>Workers</ng-container>
                      }
                    </span>
                  }
                </div>

                <div
                  class="border-border/50 bg-background/80 flex h-24 w-full overflow-hidden rounded-lg border p-1"
                  data-testid="tab-switcher-preview"
                >
                  <ng-container
                    *ngTemplateOutlet="
                      miniNode;
                      context: {
                        $implicit: tab.layout.rootPaneId,
                        nodeMap: nodeMapFor(tab.layout),
                      }
                    "
                  />
                </div>
              </button>
            } @empty {
              <div
                data-testid="tab-switcher-empty"
                class="border-border/60 bg-card/40 text-muted-foreground flex h-24 w-64 items-center justify-center rounded-xl border px-4 text-center text-xs"
                i18n
              >
                No open Tabs — release Ctrl to switch
              </div>
            }
          </div>

          @if (orderedProjects().length > 1) {
            <div
              class="text-muted-foreground flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-0.5 text-[11px]"
            >
              <span class="inline-flex items-center gap-1">
                <kbd hlmKbd class="font-mono font-normal">Tab</kbd>
                <span i18n>Tabs</span>
              </span>
              <span class="inline-flex items-center gap-1">
                <kbd hlmKbd class="font-mono font-normal">↑ ↓</kbd>
                <span i18n>Projects</span>
              </span>
              <span class="inline-flex items-center gap-1">
                <kbd hlmKbd class="font-mono font-normal">1–9</kbd>
                <span i18n>Jump</span>
              </span>
              <span class="inline-flex items-center gap-1">
                <kbd hlmKbd class="font-mono font-normal">Esc</kbd>
                <span i18n>Cancel</span>
              </span>
            </div>
          }
        </div>
      </div>

      <ng-template #miniNode let-nodeId let-nodeMap="nodeMap">
        @if (nodeOf(nodeMap, nodeId); as node) {
          @if (node._tag === 'Split') {
            <div
              class="flex min-h-0 min-w-0 flex-1 gap-1"
              [class.flex-row]="node.direction === 'horizontal'"
              [class.flex-col]="node.direction === 'vertical'"
            >
              <div
                class="flex min-h-0 min-w-0 overflow-hidden"
                [style.flex]="flexStyle(node.ratio)"
              >
                <ng-container
                  *ngTemplateOutlet="miniNode; context: { $implicit: node.first, nodeMap: nodeMap }"
                />
              </div>
              <div
                class="flex min-h-0 min-w-0 overflow-hidden"
                [style.flex]="flexStyle(1 - node.ratio)"
              >
                <ng-container
                  *ngTemplateOutlet="
                    miniNode;
                    context: { $implicit: node.second, nodeMap: nodeMap }
                  "
                />
              </div>
            </div>
          } @else {
            @let panel = node.panels[0];
            @let wp = panel ? tabs.panelWallpaper(panel) : null;
            <div
              class="border-border/50 bg-muted/40 relative flex min-h-0 min-w-0 flex-1 items-end overflow-hidden rounded-md border p-1.5"
              [attr.data-wallpaper-id]="wp?.id ?? null"
            >
              @if (wp) {
                <img [src]="wp.url" alt="" class="absolute inset-0 h-full w-full object-cover" />
                <div class="session-wallpaper-scrim absolute inset-0"></div>
              }
              <span
                class="text-foreground/90 relative z-10 truncate text-[10px] leading-tight font-medium"
              >
                {{ panel ? (tabs.panelTitle(panel) ?? untitledLabel) : '' }}
              </span>
            </div>
          }
        }
      </ng-template>
    }
  `,
})
export class TabSwitcher {
  protected readonly tabs = inject(Tabs);
  private readonly projects = inject(ProjectsState);
  private readonly sessionsState = inject(SessionsState);
  private readonly keymap = inject(Keymap);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly untitledLabel = $localize`New Session`;
  protected readonly orderedProjects = computed(() => this.projects.ordered());
  protected readonly previewProjectId = signal<ProjectId | null>(null);
  protected readonly items = signal<ReadonlyArray<WorkspaceTab>>([]);
  protected readonly selectedIndex = signal(0);
  readonly open = signal(false);

  private readonly onWindowKeyUp = (event: KeyboardEvent): void => {
    if (!this.open()) return;
    if (event.key === 'Control' || !event.ctrlKey) {
      this.commit();
    }
  };

  private readonly onWindowKeyDown = (event: KeyboardEvent): void => {
    if (!this.open()) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      this.step(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      this.step(-1);
    } else if (event.key === 'ArrowDown' || event.key === ']') {
      event.preventDefault();
      event.stopPropagation();
      if (this.orderedProjects().length > 1) this.stepProject(1);
      else this.step(1);
    } else if (event.key === 'ArrowUp' || event.key === '[') {
      event.preventDefault();
      event.stopPropagation();
      if (this.orderedProjects().length > 1) this.stepProject(-1);
      else this.step(-1);
    } else if (this.orderedProjects().length > 1 && /^Digit([1-9])$/.test(event.code)) {
      event.preventDefault();
      event.stopPropagation();
      const index = Number(event.code.slice(5)) - 1;
      this.selectProjectByIndex(index);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      this.commit();
    }
  };

  private readonly onWindowBlur = (): void => {
    if (this.open()) this.cancel();
  };

  constructor() {
    const view = this.document.defaultView;
    if (view !== null) {
      view.addEventListener('keyup', this.onWindowKeyUp, { capture: true });
      view.addEventListener('keydown', this.onWindowKeyDown, { capture: true });
      view.addEventListener('blur', this.onWindowBlur);
      this.destroyRef.onDestroy(() => {
        view.removeEventListener('keyup', this.onWindowKeyUp, { capture: true });
        view.removeEventListener('keydown', this.onWindowKeyDown, { capture: true });
        view.removeEventListener('blur', this.onWindowBlur);
      });
    }
    this.keymap.registerEscape({
      layer: 'menu',
      when: () => this.open(),
      run: () => this.cancel(),
      destroyRef: this.destroyRef,
    });
  }

  /** Opens the MRU switcher (if closed) and moves selection forward (`1`) or backward (`-1`). */
  step(delta: 1 | -1): void {
    if (!this.open()) {
      const projectId = this.tabs.activeProjectId() ?? this.orderedProjects()[0]?.id ?? null;
      if (projectId === null) return;
      const mru = this.tabs.mruTabsFor(projectId);
      if (mru.length < 2 && this.orderedProjects().length < 2) {
        const only = mru[0];
        if (only !== undefined) this.tabs.activateTab(only.id);
        return;
      }
      this.previewProjectId.set(projectId);
      this.items.set(mru);
      this.selectedIndex.set(mru.length >= 2 ? (delta === 1 ? 1 : mru.length - 1) : 0);
      this.open.set(true);
      return;
    }
    const len = this.items().length;
    if (len === 0) return;
    this.selectedIndex.set((this.selectedIndex() + delta + len) % len);
  }

  /** Cycles the previewed Project in the switcher and loads its MRU Tabs. */
  stepProject(delta: 1 | -1): void {
    const ordered = this.orderedProjects();
    if (ordered.length < 2) {
      this.step(delta);
      return;
    }
    const currentId = this.previewProjectId();
    const currentIdx = currentId === null ? -1 : ordered.findIndex((p) => p.id === currentId);
    const baseIdx = currentIdx < 0 ? 0 : currentIdx;
    const next = ordered[(baseIdx + delta + ordered.length) % ordered.length];
    if (next !== undefined) this.previewProject(next.id);
  }

  /** Jumps to the 0-based Project in the switcher's Project list. */
  selectProjectByIndex(index: number): void {
    const project = this.orderedProjects()[index];
    if (project !== undefined) this.previewProject(project.id);
  }

  /** Switches the previewed Project and updates the displayed MRU Tab cards. */
  protected previewProject(projectId: ProjectId): void {
    this.previewProjectId.set(projectId);
    const mru = this.tabs.mruTabsFor(projectId);
    this.items.set(mru);
    this.selectedIndex.set(0);
  }

  /** Immediately switches to `projectId` (clicking a Project pill). */
  protected pickProject(projectId: ProjectId): void {
    this.cancel();
    const mru = this.tabs.mruTabsFor(projectId);
    const top = mru[0];
    if (top !== undefined) this.tabs.activateTab(top.id);
    else this.tabs.switchProject(projectId);
  }

  protected projectStatus(projectId: ProjectId): SessionStatus {
    const raw = this.sessionsState.sessionsFor(projectId);
    if (raw === undefined) return 'idle';
    return maxSessionStatus(listed(raw).map((session) => session.status));
  }

  /** Activates the currently highlighted Tab (or switches to the previewed Project if it has no Tabs) and closes. */
  commit(): void {
    const selected = this.items()[this.selectedIndex()];
    const projectId = this.previewProjectId();
    this.cancel();
    if (selected !== undefined) {
      this.tabs.activateTab(selected.id);
    } else if (projectId !== null) {
      this.tabs.switchProject(projectId);
    }
  }

  /** Immediately switches to `tabId` (e.g. from clicking a preview card). */
  protected pick(tabId: TabId): void {
    this.cancel();
    this.tabs.activateTab(tabId);
  }

  /** Closes the switcher without changing the active Tab or Project. */
  cancel(): void {
    this.open.set(false);
    this.items.set([]);
    this.previewProjectId.set(null);
    this.selectedIndex.set(0);
  }

  protected nodeMapFor(layout: PaneLayout): ReadonlyMap<PaneId, PaneNode> {
    return new Map(layout.nodes.map((node) => [node.id, node]));
  }

  protected nodeOf(nodeMap: ReadonlyMap<PaneId, PaneNode>, paneId: PaneId): PaneNode | undefined {
    return nodeMap.get(paneId);
  }

  protected flexStyle(ratio: number): string {
    return `${ratio} 1 0%`;
  }
}
