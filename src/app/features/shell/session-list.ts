import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { phosphorCaretRight, phosphorPlus } from '@ng-icons/phosphor-icons/regular';
import { ActivityMark, type ActivityMarkKind } from '@ui/activity-mark';
import { HlmBadge } from '@ui/badge';
import { HlmCollapsibleImports } from '@ui/collapsible';
import { HlmContextMenuImports } from '@ui/context-menu';
import { HlmDropdownMenuImports } from '@ui/dropdown-menu';
import { HlmTooltipImports } from '@ui/tooltip';
import type { CustomGroup, CustomGroupId } from '../../../shared/projects/projects.rpc';
import type { LiveActivity, SessionId, SessionStatus } from '../../../shared/sessions/sessions.rpc';
import { Keymap } from '../../core/keymap';
import {
  ActivityTooltipContent,
  activityTooltipStatus,
  secondTicker,
  type ActivityTooltipStatus,
} from './activity-tooltip';
import { SessionContextMenu } from './session-context-menu';
import type { SessionGroup } from './session-groups';
import {
  createRovingFocus,
  wireEditorFocus,
  wirePendingFocus,
  type RovingItem,
} from './sidebar-keys';

/** One row: the title, a color-coded status mark, and a trailing age when idle or archived. */
export interface SessionRow {
  readonly id: SessionId;
  readonly title: string;
  /** Short time since the last activity ("5m", "2h"). */
  readonly age: string;
  readonly active: boolean;
  readonly untitled?: boolean;
  readonly hasDraft?: boolean;
  readonly selected: boolean;
  readonly archived: boolean;
  readonly pinned?: boolean;
  readonly canOpenInSplit?: boolean;
  readonly status: SessionStatus;
  readonly activity?: LiveActivity;
  readonly blockedTarget?: string;
  readonly errorSummary?: string;
  readonly workers?: ReadonlyArray<SidebarWorkerRow>;
  readonly workerActive?: boolean;
  /** The workflow this Session orchestrates: shown with a badge so renaming never hides it. */
  readonly workflow?: 'coordinate' | 'divide-and-conquer';
  /** The Project Custom group this Session belongs to; absent means Ungrouped. */
  readonly customGroupId?: CustomGroupId;
}

export interface SidebarWorkerRow {
  readonly id: SessionId;
  readonly ancestors: ReadonlyArray<SessionId>;
  readonly canOpenInSplit: boolean;
  readonly title: string;
  readonly status: string;
  readonly needsPermission: boolean;
  readonly running?: boolean;
  /** Localized purpose a workflow gave this Worker, shown as a badge. */
  readonly role?: string;
  readonly activity?: LiveActivity;
  readonly blockedTarget?: string;
  readonly errorSummary?: string;
  readonly active: boolean;
  readonly workers: ReadonlyArray<SidebarWorkerRow>;
}

export interface RowClickEvent {
  readonly id: SessionId;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * A Project's Sessions as labelled groups of compact rows, a "Show more"
 * button when the list is capped, and a collapsed-by-default Archived fold at the bottom.
 */
@Component({
  selector: 'app-session-list',
  imports: [
    NgTemplateOutlet,
    NgIcon,
    HlmBadge,
    HlmCollapsibleImports,
    HlmContextMenuImports,
    HlmDropdownMenuImports,
    HlmTooltipImports,
    SessionContextMenu,
    ActivityMark,
    ActivityTooltipContent,
  ],
  providers: [provideIcons({ phosphorCaretRight, phosphorPlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex flex-col',
  },
  template: `
    @for (group of groups(); track group.key ?? group.label) {
      @let groupKey = group.key ?? group.label;
      @let isCollapsed = group.label !== '' && collapsedGroups().has(groupKey);
      @let isSessionDrop = isSessionDropTarget(groupKey);
      <div
        class="flex flex-col rounded-md transition-colors duration-150 ease-out"
        [class.bg-sidebar-accent/70]="isSessionDrop"
        [class.ring-1]="isSessionDrop"
        [class.ring-inset]="isSessionDrop"
        [class.ring-ring]="isSessionDrop"
        data-testid="session-group-section"
        [attr.data-group-key]="groupKey"
        [attr.data-custom-group-id]="group.customGroupId ?? null"
        [attr.data-drop-target]="isSessionDrop ? 'true' : null"
        (dragover)="onGroupSectionDragOver($event, group)"
        (dragleave)="onGroupSectionDragLeave($event, groupKey)"
        (drop)="onGroupSectionDrop($event, group)"
      >
        @if (group.label !== '') {
          @if (group.customGroupId !== undefined && editingGroupId() === group.customGroupId) {
            <input
              #groupEditor
              data-testid="custom-group-rename"
              class="bg-background mt-2 w-full rounded-md px-2 py-1 text-xs"
              [value]="group.label"
              aria-label="Custom group name"
              i18n-aria-label
              (keydown.enter)="
                $event.preventDefault();
                saveGroupRename(group.customGroupId, group.label, groupEditor.value)
              "
              (keydown.escape)="$event.preventDefault(); cancelGroupRename()"
              (blur)="saveGroupRename(group.customGroupId, group.label, groupEditor.value)"
            />
          } @else if (group.customGroupId !== undefined) {
            @let dropPos = groupDropPosition(group.customGroupId);
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground focus-visible:ring-ring relative flex w-full items-center gap-1 rounded-md px-2 pt-3.5 pb-1 text-left text-xs transition-transform duration-150 outline-none focus-visible:ring-2 focus-visible:ring-inset active:scale-[0.99]"
              [class.opacity-50]="draggedGroupId() === group.customGroupId"
              [class.cursor-grab]="customDragEnabled()"
              data-testid="session-group"
              [attr.data-group-key]="groupKey"
              [attr.data-custom-group-id]="group.customGroupId"
              [attr.data-drop-position]="dropPos"
              [attr.draggable]="customDragEnabled() ? 'true' : null"
              [attr.aria-expanded]="!isCollapsed"
              [hlmContextMenuTrigger]="customGroupMenu"
              [hlmContextMenuTriggerData]="{
                $implicit: { id: group.customGroupId, name: group.label },
              }"
              (click)="toggleGroup.emit(groupKey)"
              (dblclick)="$event.stopPropagation(); startGroupRename(group.customGroupId)"
              (dragstart)="onGroupDragStart($event, group.customGroupId)"
              (dragover)="onCustomGroupHeaderDragOver($event, group.customGroupId)"
              (dragleave)="onCustomGroupHeaderDragLeave($event, group.customGroupId)"
              (drop)="onCustomGroupHeaderDrop($event, group.customGroupId)"
              (dragend)="clearDragState()"
            >
              @if (dropPos === 'before') {
                <span
                  class="bg-primary pointer-events-none absolute inset-x-2 top-0.5 h-0.5 rounded-full"
                  aria-hidden="true"
                ></span>
              }
              <ng-icon
                name="phosphorCaretRight"
                class="shrink-0 text-[length:--spacing(3)] transition-transform duration-150 ease-out"
                [class.rotate-90]="!isCollapsed"
                aria-hidden="true"
              />
              <span class="truncate">{{ group.label }}</span>
              @if (dropPos === 'after') {
                <span
                  class="bg-primary pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded-full"
                  aria-hidden="true"
                ></span>
              }
            </button>
          } @else {
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex w-full items-center gap-1 rounded-md px-2 pt-3.5 pb-1 text-left text-xs transition-transform duration-150 outline-none focus-visible:ring-2 focus-visible:ring-inset active:scale-[0.99]"
              data-testid="session-group"
              [attr.data-group-key]="groupKey"
              [attr.aria-expanded]="!isCollapsed"
              (click)="toggleGroup.emit(groupKey)"
            >
              <ng-icon
                name="phosphorCaretRight"
                class="shrink-0 text-[length:--spacing(3)] transition-transform duration-150 ease-out"
                [class.rotate-90]="!isCollapsed"
                aria-hidden="true"
              />
              <span class="truncate">{{ group.label }}</span>
              @if (group.mutedSuffix) {
                <span
                  class="text-muted-foreground/70 shrink-0"
                  data-testid="session-group-muted-suffix"
                  >{{ group.mutedSuffix }}</span
                >
              }
            </button>
          }
        }
        @if (!isCollapsed) {
          @for (row of group.items; track row.id) {
            <ng-container *ngTemplateOutlet="sessionRow; context: { $implicit: row }" />
          }
        }
      </div>
    }

    @if (showNewGroupButton()) {
      <button
        type="button"
        data-testid="new-custom-group"
        class="text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-ring mt-2 flex h-[30px] w-full items-center gap-1.5 rounded-md px-2 text-left text-xs transition-transform duration-150 outline-none focus-visible:ring-2 focus-visible:ring-inset active:scale-[0.99]"
        (click)="createCustomGroup.emit()"
      >
        <ng-icon
          name="phosphorPlus"
          class="shrink-0 text-[length:--spacing(3.5)]"
          aria-hidden="true"
        />
        <span i18n>New group</span>
      </button>
    }

    @if (hiddenCount() > 0) {
      <button
        #rovingItem
        type="button"
        data-testid="show-more"
        data-roving-key="show-more"
        [attr.tabindex]="roving.tabIndex('show-more')"
        class="text-muted-foreground hover:bg-sidebar-accent focus-visible:ring-ring mt-1 flex h-[30px] w-full items-center rounded-md px-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset"
        (focus)="roving.focusedKey.set('show-more')"
        (keydown)="onRovingKeydown($event, 'show-more')"
        (click)="showMore.emit()"
        i18n
      >
        Show {{ hiddenCount() }} more
      </button>
    }

    @if (archived().length > 0) {
      <div class="mt-2">
        <button
          #rovingItem
          type="button"
          data-testid="archived-fold"
          data-roving-key="archived-fold"
          [attr.tabindex]="roving.tabIndex('archived-fold')"
          class="text-muted-foreground hover:bg-sidebar-accent focus-visible:ring-ring flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset"
          [attr.aria-expanded]="archivedOpen()"
          [hlmContextMenuTrigger]="archivedFoldMenu"
          (focus)="roving.focusedKey.set('archived-fold')"
          (keydown)="onRovingKeydown($event, 'archived-fold')"
          (click)="toggleArchived.emit()"
        >
          <svg
            class="size-3.5 shrink-0 transition-transform"
            [class.rotate-90]="archivedOpen()"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <span i18n
            >Archived (<span class="tabular-nums">{{ archived().length }}</span
            >)</span
          >
        </button>
        @if (archivedOpen()) {
          <div class="mt-0.5 flex flex-col" data-testid="archived-list">
            @for (row of archived(); track row.id) {
              <ng-container *ngTemplateOutlet="sessionRow; context: { $implicit: row }" />
            }
          </div>
        }
      </div>
    }

    <ng-template #sessionRow let-row>
      @if (editing() === row.id) {
        <input
          #editor
          data-testid="session-rename"
          class="bg-background w-full rounded-md px-2 py-1 text-sm"
          [value]="row.untitled ? '' : row.title"
          aria-label="Session title"
          i18n-aria-label
          (keydown.enter)="$event.preventDefault(); save(row, editor.value, true)"
          (blur)="save(row, editor.value, false)"
        />
      } @else {
        <ng-template #sessionTip>
          <app-activity-tooltip-content [title]="row.title" [status]="sessionTipStatus(row)" />
        </ng-template>
        <button
          #rovingItem
          #sessionRowBtn
          type="button"
          data-testid="session-row"
          [attr.data-roving-key]="row.id"
          [attr.tabindex]="roving.tabIndex(row.id)"
          [attr.data-archived]="row.archived ? 'true' : null"
          [attr.data-session-id]="row.id"
          [attr.aria-current]="row.active && !row.workerActive ? 'page' : null"
          [attr.aria-selected]="row.selected"
          [attr.data-selected]="row.selected ? 'true' : null"
          [attr.draggable]="canDragSession(row) ? 'true' : null"
          [class]="rowClasses(row)"
          [class.opacity-50]="draggedSession()?.id === row.id"
          [hlmTooltip]="sessionTip"
          position="right"
          [hlmContextMenuTrigger]="sessionMenu"
          [hlmContextMenuTriggerData]="{ $implicit: row.id }"
          (focus)="roving.focusedKey.set(row.id)"
          (keydown)="onRovingKeydown($event, row.id, row)"
          (click)="onRowClick(row.id, $event)"
          (dblclick)="startRename(row.id)"
          (dragstart)="onSessionDragStart($event, row)"
          (dragend)="clearDragState()"
        >
          <span class="flex w-full items-center gap-2">
            @if (!row.archived) {
              <app-activity-mark [kind]="row.status" />
            }
            <span class="flex min-w-0 flex-1 flex-col">
              <span
                class="truncate"
                [class.text-muted-foreground]="row.archived || row.untitled"
                [class.italic]="row.hasDraft"
                [attr.data-has-draft]="row.hasDraft ? 'true' : null"
                data-testid="session-title"
                >{{ row.title }}</span
              >
              @switch (row.workflow) {
                @case ('coordinate') {
                  <span hlmBadge variant="secondary" data-testid="coordinator-badge" i18n
                    >Coordinator</span
                  >
                }
                @case ('divide-and-conquer') {
                  <span hlmBadge variant="secondary" data-testid="coordinator-badge" i18n
                    >Divide and conquer</span
                  >
                }
              }
            </span>
            @if (row.archived || row.status === 'idle') {
              <span
                class="text-muted-foreground shrink-0 whitespace-nowrap text-xs tabular-nums"
                data-testid="session-age"
                >{{ row.age }}</span
              >
            }
          </span>
        </button>
      }
      @if (row.workers?.length > 0) {
        <div
          hlmCollapsible
          [expanded]="workersOpen(row)"
          (expandedChange)="setWorkersOpen(row.id, $event)"
        >
          <button
            hlmCollapsibleTrigger
            type="button"
            data-testid="sidebar-workers-toggle"
            class="text-muted-foreground hover:text-foreground focus-visible:ring-ring ms-3 flex h-6 items-center gap-1.5 rounded-md ps-1.5 pe-1.5 text-xs focus-visible:ring-2"
          >
            <svg
              class="size-3 shrink-0 transition-transform"
              [class.rotate-90]="workersOpen(row)"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
            <span i18n
              >Workers (<span class="tabular-nums">{{ row.workers.length }}</span
              >)</span
            >
            @if (workersSummaryKind(row); as kind) {
              <app-activity-mark [kind]="kind" />
            }
          </button>
          <div hlmCollapsibleContent>
            @if (workersOpen(row)) {
              <ng-container *ngTemplateOutlet="workerRows; context: { $implicit: row.workers }" />
            }
          </div>
        </div>
      }
    </ng-template>

    <ng-template #workerRows let-workers>
      @if (workers?.length > 0) {
        <ul
          class="border-sidebar-border ms-3 min-w-0 border-s ps-1.5"
          data-testid="sidebar-workers"
        >
          @for (worker of workers; track worker.id) {
            <li class="min-w-0">
              <ng-template #workerTip>
                <app-activity-tooltip-content
                  [title]="worker.title"
                  [status]="workerTipStatus(worker)"
                />
              </ng-template>
              <button
                #rovingItem
                type="button"
                data-testid="sidebar-worker-row"
                [attr.data-roving-key]="worker.id"
                [attr.tabindex]="roving.tabIndex(worker.id)"
                [attr.aria-current]="worker.active ? 'page' : null"
                [hlmTooltip]="workerTip"
                position="right"
                [hlmContextMenuTrigger]="workerMenu"
                [hlmContextMenuTriggerData]="{ $implicit: worker }"
                [class.bg-sidebar-accent]="worker.active"
                class="hover:bg-sidebar-accent focus-visible:ring-ring flex min-h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-start text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset"
                (focus)="roving.focusedKey.set(worker.id)"
                (keydown)="onRovingKeydown($event, worker.id)"
                (click)="workerOpen.emit(worker)"
              >
                <app-activity-mark [kind]="workerMarkKind(worker)" />
                <span class="min-w-0 flex-1 truncate">{{ worker.title }}</span>
                @if (worker.role; as role) {
                  <span
                    hlmBadge
                    variant="outline"
                    class="max-w-28"
                    [attr.title]="role"
                    data-testid="worker-role"
                    ><span class="truncate">{{ role }}</span></span
                  >
                }
              </button>
              <ng-container
                *ngTemplateOutlet="workerRows; context: { $implicit: worker.workers }"
              />
            </li>
          }
        </ul>
      }
    </ng-template>

    <ng-template #workerMenu let-worker>
      <hlm-dropdown-menu class="w-52">
        <button
          type="button"
          hlmDropdownMenuItem
          data-testid="worker-open-in-split"
          [disabled]="!worker.canOpenInSplit"
          (triggered)="workerOpenInSplit.emit(worker)"
          i18n
        >
          Open in split
        </button>
      </hlm-dropdown-menu>
    </ng-template>

    <ng-template #sessionMenu let-rowId>
      @if (rowById(rowId); as row) {
        <app-session-context-menu
          [archived]="row.archived"
          [pinned]="row.pinned === true"
          [selected]="row.selected"
          [selectedCount]="selectedCount()"
          [selectedAllArchived]="selectedAllArchived()"
          [canOpenInSplit]="row.canOpenInSplit !== false"
          [showMoveToGroup]="true"
          [customGroups]="customGroups()"
          [currentGroupId]="row.customGroupId"
          (open)="menuOpen.emit(row)"
          (openInNewTab)="menuOpenInNewTab.emit(row)"
          (openInSplit)="menuOpenInSplit.emit(row)"
          (rename)="startRename(row.id)"
          (togglePin)="menuTogglePin.emit(row)"
          (archive)="menuArchive.emit(row)"
          (unarchive)="menuUnarchive.emit(row)"
          (delete)="menuDelete.emit(row)"
          (moveToGroup)="menuMoveToGroup.emit({ row, customGroupId: $event })"
          (createGroupAndMove)="menuCreateGroupAndMove.emit(row)"
        />
      }
    </ng-template>

    <ng-template #customGroupMenu let-group>
      <hlm-dropdown-menu class="w-44" data-testid="custom-group-context-menu">
        <button
          type="button"
          hlmDropdownMenuItem
          data-testid="custom-group-menu-rename"
          (triggered)="startGroupRename(group.id)"
          i18n
        >
          Rename
        </button>
        <button
          type="button"
          hlmDropdownMenuItem
          variant="destructive"
          data-testid="custom-group-menu-delete"
          (triggered)="deleteCustomGroup.emit(group.id)"
          i18n
        >
          Delete
        </button>
      </hlm-dropdown-menu>
    </ng-template>

    <ng-template #archivedFoldMenu>
      <hlm-dropdown-menu class="w-48" data-testid="archived-fold-menu">
        <button
          type="button"
          hlmDropdownMenuItem
          data-testid="archived-menu-unarchive-all"
          (triggered)="unarchiveAll.emit()"
          i18n
        >
          Unarchive all (<span class="tabular-nums">{{ archived().length }}</span
          >)
        </button>
        <button
          type="button"
          hlmDropdownMenuItem
          variant="destructive"
          data-testid="archived-menu-delete-all"
          (triggered)="deleteAllArchived.emit()"
          i18n
        >
          Delete all (<span class="tabular-nums">{{ archived().length }}</span
          >)…
        </button>
      </hlm-dropdown-menu>
    </ng-template>
  `,
})
export class SessionList {
  readonly groups = input.required<ReadonlyArray<SessionGroup<SessionRow>>>();
  /** Sessions the cap hides behind "Show more". */
  readonly hiddenCount = input(0);
  readonly archived = input<ReadonlyArray<SessionRow>>([]);
  readonly archivedOpen = input(false);
  readonly selectedCount = input(0);
  readonly selectedAllArchived = input(false);

  readonly collapsedGroups = input<ReadonlySet<string>>(new Set());
  readonly customGroups = input<ReadonlyArray<CustomGroup>>([]);
  readonly showNewGroupButton = input(false);
  readonly customDragEnabled = input(false);

  readonly rowClick = output<RowClickEvent>();
  readonly toggleGroup = output<string>();
  readonly createCustomGroup = output();
  readonly renameCustomGroup = output<{ readonly groupId: CustomGroupId; readonly name: string }>();
  readonly deleteCustomGroup = output<CustomGroupId>();
  readonly reorderCustomGroups = output<ReadonlyArray<CustomGroupId>>();
  readonly dropSessionOnGroup = output<{
    readonly row: SessionRow;
    readonly customGroupId: CustomGroupId | null;
  }>();
  readonly menuMoveToGroup = output<{
    readonly row: SessionRow;
    readonly customGroupId: CustomGroupId | null;
  }>();
  readonly menuCreateGroupAndMove = output<SessionRow>();
  readonly workerOpen = output<SidebarWorkerRow>();
  readonly workerOpenInSplit = output<SidebarWorkerRow>();
  readonly toggleSelect = output<SessionId>();
  readonly extendSelection = output<{ readonly from: SessionId; readonly to: SessionId }>();
  readonly deleteKey = output<SessionRow>();
  readonly rename = output<{ readonly id: SessionId; readonly title: string }>();
  readonly showMore = output();
  readonly toggleArchived = output();
  readonly clearSelection = output();
  readonly menuOpen = output<SessionRow>();
  readonly menuOpenInNewTab = output<SessionRow>();
  readonly menuOpenInSplit = output<SessionRow>();
  readonly menuTogglePin = output<SessionRow>();
  readonly menuArchive = output<SessionRow>();
  readonly menuUnarchive = output<SessionRow>();
  readonly menuDelete = output<SessionRow>();
  readonly unarchiveAll = output();
  readonly deleteAllArchived = output();

  private readonly keymap = inject(Keymap);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly now = secondTicker(this.destroyRef);
  protected readonly editing = signal<SessionId | null>(null);
  protected readonly editingGroupId = signal<CustomGroupId | null>(null);
  protected readonly draggedSession = signal<SessionRow | null>(null);
  protected readonly draggedGroupId = signal<CustomGroupId | null>(null);
  private readonly hoveredSessionDropGroupKey = signal<string | null>(null);
  private readonly groupDropTarget = signal<{
    readonly groupId: CustomGroupId;
    readonly position: 'before' | 'after';
  } | null>(null);
  private readonly openWorkers = signal<ReadonlySet<SessionId>>(new Set());
  private readonly pendingFocusId = signal<SessionId | null>(null);
  private readonly editor = viewChild<ElementRef<HTMLInputElement>>('editor');
  private readonly groupEditor = viewChild<ElementRef<HTMLInputElement>>('groupEditor');
  private readonly rowButtons = viewChildren<ElementRef<HTMLButtonElement>>('sessionRowBtn');
  private readonly rovingElements = viewChildren<ElementRef<HTMLButtonElement>>('rovingItem');

  private readonly rovingItems = computed((): ReadonlyArray<RovingItem> => {
    const items: RovingItem[] = [];
    const addWorkers = (workers: ReadonlyArray<SidebarWorkerRow>): void => {
      for (const worker of workers) {
        items.push({ key: worker.id, active: worker.active });
        addWorkers(worker.workers);
      }
    };
    const addSession = (row: SessionRow): void => {
      items.push({ key: row.id, sessionId: row.id, active: row.active && !row.workerActive });
      if (this.workersOpen(row)) addWorkers(row.workers ?? []);
    };
    const collapsed = this.collapsedGroups();
    for (const group of this.groups()) {
      const groupKey = group.key ?? group.label;
      if (group.label !== '' && collapsed.has(groupKey)) continue;
      for (const row of group.items) {
        addSession(row);
      }
    }
    if (this.hiddenCount() > 0) items.push({ key: 'show-more' });
    if (this.archived().length > 0) {
      items.push({ key: 'archived-fold' });
      if (this.archivedOpen()) {
        for (const row of this.archived()) {
          addSession(row);
        }
      }
    }
    return items;
  });

  protected readonly roving = createRovingFocus({
    items: this.rovingItems,
    elements: this.rovingElements,
    isEditing: () => this.editing() !== null,
  });

  constructor() {
    this.keymap.registerEscape({
      layer: 'rename',
      when: () => this.editing() !== null || this.editingGroupId() !== null,
      run: () => {
        if (this.editingGroupId() !== null) this.cancelGroupRename();
        else this.cancel(true);
      },
      destroyRef: this.destroyRef,
    });
    wireEditorFocus(this.editor);
    wireEditorFocus(this.groupEditor);
    wirePendingFocus({
      pendingId: this.pendingFocusId,
      isEditing: () => this.editing() !== null,
      elements: this.rowButtons,
      attribute: 'data-session-id',
      onFocused: (id) => this.roving.focusedKey.set(id),
    });
  }

  protected onRovingKeydown(event: KeyboardEvent, key: string, row?: SessionRow): void {
    this.roving.handleKeydown(event, {
      key,
      ...(row === undefined ? {} : { sessionId: row.id }),
      onToggleSelect: () => {
        if (row !== undefined) this.toggleSelect.emit(row.id);
      },
      onExtendSelection: (to) => {
        if (row !== undefined) this.extendSelection.emit({ from: row.id, to });
      },
      onStartRename: () => {
        if (row !== undefined) this.startRename(row.id);
      },
      onDelete: () => {
        if (row !== undefined) this.deleteKey.emit(row);
      },
    });
  }

  /** Opens inline rename for the given Session row (double-click, F2, or context menu). */
  startRename(id: SessionId): void {
    this.editingGroupId.set(null);
    this.editing.set(id);
  }

  /** Opens inline rename for the given Custom group header (double-click or context menu). */
  startGroupRename(groupId: CustomGroupId): void {
    this.editing.set(null);
    this.editingGroupId.set(groupId);
  }

  protected saveGroupRename(groupId: CustomGroupId, initial: string, value: string): void {
    if (this.editingGroupId() !== groupId) return;
    this.editingGroupId.set(null);
    const trimmed = value.trim();
    if (trimmed.length > 0 && trimmed !== initial) {
      this.renameCustomGroup.emit({ groupId, name: trimmed });
    }
  }

  protected cancelGroupRename(): void {
    this.editingGroupId.set(null);
  }

  protected save(row: SessionRow, title: string, restoreFocus: boolean): void {
    if (this.editing() !== row.id) return;
    this.editing.set(null);
    if (restoreFocus) this.pendingFocusId.set(row.id);
    const trimmed = title.trim();
    const initial = row.untitled ? '' : row.title;
    if (trimmed !== initial) this.rename.emit({ id: row.id, title });
  }

  protected cancel(restoreFocus = false): void {
    const id = this.editing();
    this.editing.set(null);
    if (restoreFocus && id !== null) this.pendingFocusId.set(id);
  }

  protected rowById(id: SessionId): SessionRow | undefined {
    for (const group of this.groups()) {
      const match = group.items.find((row) => row.id === id);
      if (match !== undefined) return match;
    }
    return this.archived().find((row) => row.id === id);
  }

  protected onRowClick(id: SessionId, event: MouseEvent): void {
    this.rowClick.emit({
      id,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
    });
  }

  protected sessionTipStatus(row: SessionRow): ActivityTooltipStatus | null {
    if (row.archived) return null;
    return activityTooltipStatus(
      {
        status: row.status,
        ...(row.activity === undefined ? {} : { activity: row.activity }),
        ...(row.blockedTarget === undefined ? {} : { blockedTarget: row.blockedTarget }),
        ...(row.errorSummary === undefined ? {} : { errorSummary: row.errorSummary }),
      },
      this.now(),
    );
  }

  /** Whether a Session's Workers are shown: closed by default, open while one of them is the viewed Session. */
  protected workersOpen(row: SessionRow): boolean {
    return row.workerActive === true || this.openWorkers().has(row.id);
  }

  protected setWorkersOpen(id: SessionId, open: boolean): void {
    this.openWorkers.update((current) => {
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** What a closed Workers fold still has to say: a blocked or working Worker, else nothing. */
  protected workersSummaryKind(row: SessionRow): ActivityMarkKind | null {
    const workers = row.workers ?? [];
    if (workers.some((worker) => worker.needsPermission)) return 'blocked';
    if (workers.some((worker) => worker.running === true)) return 'working';
    return null;
  }

  protected workerMarkKind(worker: SidebarWorkerRow): ActivityMarkKind {
    if (worker.needsPermission) return 'blocked';
    if (worker.running === true) return 'working';
    return 'idle';
  }

  protected workerTipStatus(worker: SidebarWorkerRow): ActivityTooltipStatus | null {
    const status: SessionStatus = worker.needsPermission
      ? 'blocked'
      : worker.running === true
        ? 'working'
        : 'idle';
    return activityTooltipStatus(
      {
        status,
        ...(worker.activity === undefined ? {} : { activity: worker.activity }),
        ...(worker.blockedTarget === undefined ? {} : { blockedTarget: worker.blockedTarget }),
        ...(worker.errorSummary === undefined ? {} : { errorSummary: worker.errorSummary }),
        fallbackStatus: worker.status,
      },
      this.now(),
    );
  }

  protected rowClasses(row: SessionRow): string {
    const base =
      'flex min-h-[30px] shrink-0 flex-col justify-center rounded-md px-2 py-1 text-left text-sm select-none outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';
    if (row.selected) {
      return row.active
        ? `${base} bg-primary/15 text-sidebar-accent-foreground ring-1 ring-inset ring-primary/50 font-medium`
        : `${base} bg-primary/15 ring-1 ring-inset ring-primary/40`;
    }
    if (row.active) return `${base} bg-sidebar-accent text-sidebar-accent-foreground font-medium`;
    return `${base} text-foreground/80 hover:bg-sidebar-accent`;
  }

  protected canDragSession(row: SessionRow): boolean {
    return this.customDragEnabled() && !row.archived;
  }

  protected isSessionDropTarget(groupKey: string): boolean {
    return this.draggedSession() !== null && this.hoveredSessionDropGroupKey() === groupKey;
  }

  protected groupDropPosition(groupId: CustomGroupId): 'before' | 'after' | null {
    const target = this.groupDropTarget();
    if (target === null || target.groupId !== groupId) return null;
    return target.position;
  }

  protected onSessionDragStart(event: DragEvent, row: SessionRow): void {
    if (!this.canDragSession(row)) {
      event.preventDefault();
      return;
    }
    this.draggedSession.set(row);
    this.draggedGroupId.set(null);
    this.groupDropTarget.set(null);
    if (event.dataTransfer !== null) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-spence-session', row.id);
      event.dataTransfer.setData('text/plain', row.id);
    }
  }

  protected onGroupSectionDragOver(event: DragEvent, group: SessionGroup<SessionRow>): void {
    if (!this.customDragEnabled() || this.draggedSession() === null) return;
    const groupKey = group.key ?? group.label;
    if (group.customGroupId === undefined && groupKey !== 'ungrouped') return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move';
    if (this.hoveredSessionDropGroupKey() !== groupKey) {
      this.hoveredSessionDropGroupKey.set(groupKey);
    }
  }

  protected onGroupSectionDragLeave(event: DragEvent, groupKey: string): void {
    if (this.hoveredSessionDropGroupKey() !== groupKey) return;
    if (!this.isLeavingElement(event)) return;
    this.hoveredSessionDropGroupKey.set(null);
  }

  protected onGroupSectionDrop(event: DragEvent, group: SessionGroup<SessionRow>): void {
    const row = this.draggedSession();
    if (!this.customDragEnabled() || row === null) return;
    const groupKey = group.key ?? group.label;
    if (group.customGroupId === undefined && groupKey !== 'ungrouped') return;
    event.preventDefault();
    const targetGroupId = group.customGroupId ?? null;
    this.clearDragState();
    if ((row.customGroupId ?? null) === targetGroupId) return;
    this.dropSessionOnGroup.emit({ row, customGroupId: targetGroupId });
  }

  protected onGroupDragStart(event: DragEvent, groupId: CustomGroupId): void {
    if (!this.customDragEnabled()) {
      event.preventDefault();
      return;
    }
    this.draggedGroupId.set(groupId);
    this.draggedSession.set(null);
    this.hoveredSessionDropGroupKey.set(null);
    if (event.dataTransfer !== null) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-spence-custom-group', groupId);
      event.dataTransfer.setData('text/plain', groupId);
    }
  }

  protected onCustomGroupHeaderDragOver(event: DragEvent, targetGroupId: CustomGroupId): void {
    const sourceId = this.draggedGroupId();
    if (!this.customDragEnabled() || sourceId === null || sourceId === targetGroupId) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move';
    const target = event.currentTarget;
    if (!(target instanceof HTMLElement)) return;
    const rect = target.getBoundingClientRect();
    const position: 'before' | 'after' =
      event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    const current = this.groupDropTarget();
    if (current?.groupId !== targetGroupId || current.position !== position) {
      this.groupDropTarget.set({ groupId: targetGroupId, position });
    }
  }

  protected onCustomGroupHeaderDragLeave(event: DragEvent, targetGroupId: CustomGroupId): void {
    if (this.groupDropTarget()?.groupId !== targetGroupId) return;
    if (!this.isLeavingElement(event)) return;
    this.groupDropTarget.set(null);
  }

  private isLeavingElement(event: DragEvent): boolean {
    const currentTarget = event.currentTarget;
    const related = event.relatedTarget;
    return !(
      currentTarget instanceof Node &&
      related instanceof Node &&
      currentTarget.contains(related)
    );
  }

  protected onCustomGroupHeaderDrop(event: DragEvent, targetGroupId: CustomGroupId): void {
    const sourceId = this.draggedGroupId();
    if (!this.customDragEnabled() || sourceId === null || sourceId === targetGroupId) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const rect = target instanceof HTMLElement ? target.getBoundingClientRect() : null;
    const position: 'before' | 'after' =
      this.groupDropTarget()?.groupId === targetGroupId
        ? (this.groupDropTarget()?.position ?? 'before')
        : rect !== null && event.clientY >= rect.top + rect.height / 2
          ? 'after'
          : 'before';
    this.clearDragState();

    const currentIds = this.customGroups().map((g) => g.id);
    const remaining = currentIds.filter((id) => id !== sourceId);
    const targetIndex = remaining.indexOf(targetGroupId);
    if (targetIndex < 0) return;
    const insertAt = position === 'before' ? targetIndex : targetIndex + 1;
    const nextIds = [...remaining.slice(0, insertAt), sourceId, ...remaining.slice(insertAt)];
    if (nextIds.every((id, index) => id === currentIds[index])) return;
    this.reorderCustomGroups.emit(nextIds);
  }

  protected clearDragState(): void {
    this.draggedSession.set(null);
    this.draggedGroupId.set(null);
    this.hoveredSessionDropGroupKey.set(null);
    this.groupDropTarget.set(null);
  }
}
