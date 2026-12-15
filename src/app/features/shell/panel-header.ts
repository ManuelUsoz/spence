import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { AgentTile } from '@ui/agent-tile';
import { HlmButtonImports } from '@ui/button';
import { HlmInputImports } from '@ui/input';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import type { SessionId } from '../../../shared/sessions/sessions.rpc';
import type { PaneId, TabId, WorkspacePanel } from '../../../shared/tabs/tabs.rpc';
import { Keymap } from '../../core/keymap';
import { PanelRegistry, type PanelHeaderMeta } from '../../core/panel-registry';
import { SessionToolbar } from '../../core/session-toolbar';
import { Tabs, titleOf } from '../../core/tabs';
import { PanelSessionActions } from './panel-session-actions';
import { SessionsState } from './sessions-state';
import { wireEditorFocus } from './sidebar-keys';

/**
 * Borderless floating per-Pane control row over the Session chat: hides duplicate Session titles
 * and `×` close on Session Panels, keeping the per-Session `⋯` actions menu (`Mod+Shift+K`).
 */
@Component({
  selector: 'app-panel-header',
  imports: [AgentTile, HlmButtonImports, HlmInputImports, PanelSessionActions],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0' },
  template: `
    <header
      class="@container/panel-header flex min-h-10 min-w-0 items-start justify-between gap-2 px-3 pt-2 transition-opacity"
      [class]="headerClasses()"
      data-testid="panel-header"
    >
      <div class="flex min-w-0 flex-1 items-center gap-1.5">
        @if (worker(); as crumb) {
          <div
            class="border-border/40 bg-background/70 pointer-events-auto flex h-7 max-w-full min-w-0 items-center gap-1.5 overflow-hidden rounded-full border px-2 shadow-2xs backdrop-blur-md"
          >
            <button
              hlmBtn
              type="button"
              variant="ghost"
              size="sm"
              data-testid="worker-parent"
              class="text-muted-foreground -ms-1 h-6 min-w-7 max-w-44 shrink rounded-full px-1.5 font-normal"
              title="Back to the parent Session"
              i18n-title
              (click)="openSession(crumb.parentId, true)"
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
              <span class="min-w-0 truncate" data-testid="worker-parent-title">{{
                parentTitle()
              }}</span>
            </button>
            <span aria-hidden="true" class="text-muted-foreground/60 shrink-0 text-xs select-none"
              >/</span
            >
            @if (renaming()) {
              <input
                #titleEditor
                hlmInput
                data-testid="panel-rename"
                class="bg-background/90 h-5 min-w-28 flex-1 text-xs font-medium"
                [value]="rawSessionTitle() ?? ''"
                aria-label="Session title"
                i18n-aria-label
                (keydown.enter)="$event.preventDefault(); saveRename(titleEditor.value, true)"
                (blur)="saveRename(titleEditor.value, false)"
              />
            } @else {
              <span
                class="min-w-0 truncate text-xs font-medium"
                [class.text-muted-foreground]="untitled()"
                data-testid="panel-title"
                (dblclick)="startRename()"
                >{{ title() }}</span
              >
            }
            <span
              class="text-muted-foreground flex shrink-0 items-center gap-1 text-xs whitespace-nowrap"
              data-testid="worker-kind"
            >
              <app-agent-tile [agentId]="crumb.agentId" [name]="crumb.agentName" size="sm" />
              @if (crumb.modelName ?? crumb.agentName; as model) {
                <span i18n>Worker · {{ model }}</span>
              }
            </span>
            @if (crumb.working) {
              <span
                class="text-muted-foreground flex shrink-0 items-center gap-1 text-xs"
                data-testid="worker-working"
              >
                <span
                  aria-hidden="true"
                  class="size-3 motion-safe:animate-spin rounded-full border-2 border-current border-t-transparent"
                ></span>
                <span i18n>Working</span>
              </span>
            }
            @if (crumb.waitingAncestorId; as waitingId) {
              <button
                type="button"
                class="focus-visible:ring-ring flex h-5 shrink-0 items-center gap-1.5 rounded-full bg-[color-mix(in_oklch,var(--attention)_16%,transparent)] px-2 text-xs text-[var(--attention)] outline-none focus-visible:ring-2"
                data-testid="parent-needs-you"
                (click)="openSession(waitingId)"
              >
                <span aria-hidden="true" class="size-1.5 rounded-full bg-[var(--attention)]"></span>
                <span i18n>Parent needs you</span>
              </button>
            }
          </div>
        } @else if (renaming()) {
          <input
            #titleEditor
            hlmInput
            data-testid="panel-rename"
            class="bg-background/90 pointer-events-auto h-7 max-w-64 min-w-0 flex-1 rounded-full px-3 text-xs font-medium backdrop-blur-md"
            [value]="rawSessionTitle() ?? ''"
            aria-label="Session title"
            i18n-aria-label
            (keydown.enter)="$event.preventDefault(); saveRename(titleEditor.value, true)"
            (blur)="saveRename(titleEditor.value, false)"
          />
        } @else if (showVisibleTitle()) {
          <span
            class="border-border/40 bg-background/70 pointer-events-auto inline-flex h-7 max-w-64 min-w-0 items-center rounded-full border px-2.5 text-xs font-medium shadow-2xs backdrop-blur-md"
          >
            <span
              class="min-w-0 truncate"
              [class.text-muted-foreground]="untitled()"
              data-testid="panel-title"
              (dblclick)="startRename()"
              >{{ title() }}</span
            >
          </span>
        } @else {
          <span
            class="sr-only"
            [class.text-muted-foreground]="untitled()"
            data-testid="panel-title"
            (dblclick)="startRename()"
            >{{ title() }}</span
          >
        }
      </div>

      <div class="pointer-events-auto flex shrink-0 items-start gap-1.5">
        <app-panel-session-actions
          [isSessionPanel]="isSessionPanel()"
          [panel]="panel()"
          [projectId]="projectId()"
          [projectName]="projectName()"
          [keptSessionId]="keptSessionId()"
          [liveSessionId]="liveSessionId()"
          [focused]="focused()"
          [title]="title()"
          (startRename)="startRename()"
        />

        @if (showCloseButton()) {
          <div
            class="border-border/40 bg-background/70 flex shrink-0 items-center gap-0.5 rounded-full border p-0.5 shadow-2xs backdrop-blur-md"
          >
            <button
              hlmBtn
              type="button"
              variant="ghost"
              size="icon-sm"
              data-testid="panel-close"
              aria-label="Close Panel"
              i18n-aria-label
              class="text-muted-foreground rounded-full"
              (mousedown)="$event.stopPropagation()"
              (focusin)="$event.stopPropagation()"
              (click)="closePanel($event)"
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
          </div>
        }
      </div>
    </header>
  `,
})
export class PanelHeader {
  readonly tabId = input<TabId | null>(null);
  readonly panel = input.required<WorkspacePanel>();
  readonly paneId = input<PaneId | null>(null);
  readonly projectId = input.required<ProjectId>();
  readonly projectName = input('');
  readonly focused = input(true);

  private readonly keymap = inject(Keymap);
  private readonly toolbar = inject(SessionToolbar);
  private readonly registry = inject(PanelRegistry);
  private readonly tabs = inject(Tabs);
  private readonly sessionsState = inject(SessionsState);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly renaming = signal(false);

  protected readonly isSessionPanel = computed(() => this.panel().spec._tag === 'Session');

  protected readonly hasDistinctTabTitle = computed((): boolean => {
    const tid = this.tabId();
    if (tid === null) return false;
    const tab = this.tabs.tabs().find((candidate) => candidate.id === tid);
    const custom = tab?.customTitle?.trim();
    return custom !== undefined && custom !== '' && custom !== this.title();
  });

  protected readonly showVisibleTitle = computed(
    () => !this.isSessionPanel() || this.worker() !== null || this.hasDistinctTabTitle(),
  );

  protected readonly showCloseButton = computed(() => !this.isSessionPanel());

  protected readonly headerClasses = computed(() => (this.renaming() ? '' : 'select-none'));
  private readonly titleEditor = viewChild<ElementRef<HTMLInputElement>>('titleEditor');
  private readonly actionsMenu = viewChild(PanelSessionActions);

  /** Kept SessionId (`null` for drafts and non-Session Panels): eligible for Rename, Archive, and Delete. */
  protected readonly keptSessionId = computed((): SessionId | null => {
    const spec = this.panel().spec;
    if (spec._tag !== 'Session' || spec.draft === true || spec.sessionId === undefined) return null;
    return spec.sessionId;
  });

  /** Live SessionId (including drafts once main started them): binds SessionToolbar. */
  protected readonly liveSessionId = computed((): SessionId | null => {
    const spec = this.panel().spec;
    return spec._tag === 'Session' ? (spec.sessionId ?? null) : null;
  });

  protected readonly worker = computed(
    () => this.toolbar.entryFor(this.liveSessionId())?.worker?.() ?? null,
  );

  protected readonly parentTitle = computed(() => {
    const id = this.worker()?.parentId;
    if (id === undefined) return '';
    const live = this.tabs.liveState(id);
    const known = live === undefined ? null : titleOf(live.title);
    return known ?? this.sessionsState.titleFor(id, $localize`Parent Session`);
  });

  private readonly headerMeta = computed((): PanelHeaderMeta => {
    const panel = this.panel();
    const def = this.registry.get(panel.spec._tag);
    if (def?.headerMeta !== undefined) {
      return def.headerMeta(
        {
          panel,
          projectId: this.projectId(),
          projectName: this.projectName(),
          focused: this.focused(),
        },
        (id) => this.tabs.sessionStatus(id)?.title ?? null,
      );
    }
    const fallback = this.tabs.panelTitle(panel);
    if (fallback !== null) return { title: fallback, untitled: false };
    if (panel.spec._tag === 'Session') return { title: $localize`New Session`, untitled: true };
    return { title: panel.spec._tag, untitled: false };
  });

  protected readonly title = computed(() => this.headerMeta().title);
  protected readonly untitled = computed(() => this.headerMeta().untitled === true);

  protected readonly rawSessionTitle = computed((): string | null => {
    const id = this.keptSessionId();
    return id === null ? null : (this.tabs.sessionStatus(id)?.title ?? null);
  });

  constructor() {
    wireEditorFocus(this.titleEditor);
    effect(() => {
      this.panel().id;
      this.keptSessionId();
      untracked(() => this.renaming.set(false));
    });
    this.keymap.registerEscape({
      layer: 'rename',
      when: () => this.renaming(),
      run: () => this.renaming.set(false),
      destroyRef: this.destroyRef,
    });
  }

  protected openSession(id: SessionId, fromWorker = false): void {
    const live = this.tabs.liveState(id);
    const known = live === undefined ? null : titleOf(live.title);
    const session = {
      id,
      projectId: this.projectId(),
      title: known ?? this.sessionsState.titleFor(id, this.parentTitle()),
    };
    if (fromWorker) this.tabs.returnToParent(session, this.panel().id);
    else this.tabs.open(session);
  }

  protected closePanel(event: MouseEvent): void {
    event.stopPropagation();
    this.tabs.closePanel(this.panel().id);
  }

  protected startRename(): void {
    if (this.keptSessionId() !== null) this.renaming.set(true);
  }

  protected saveRename(title: string, restoreFocus: boolean): void {
    if (!this.renaming()) return;
    this.renaming.set(false);
    const id = this.keptSessionId();
    if (id === null) return;
    if (title.trim() !== (this.rawSessionTitle() ?? '')) {
      void this.sessionsState.rename(id, title);
    }
    if (restoreFocus) queueMicrotask(() => this.actionsMenu()?.focusTrigger());
  }
}
