import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import type { TabId } from '../../../shared/tabs/tabs.rpc';
import { Keymap } from '../../core/keymap';
import { Tabs } from '../../core/tabs';

export const DRAG_THRESHOLD_PX = 5;

export interface TabDropTarget {
  readonly projectId: ProjectId;
  readonly fromTabId: TabId;
  readonly overTabId: TabId;
}

export interface TabDragRegistration {
  readonly projectId: () => ProjectId | null;
  readonly tabId: () => TabId;
  readonly element: HTMLElement;
}

interface PendingTabDrag {
  readonly pointerId: number | null;
  readonly startX: number;
  readonly startY: number;
  readonly projectId: ProjectId;
  readonly tabId: TabId;
}

interface ActiveTabDrag {
  readonly projectId: ProjectId;
  readonly tabId: TabId;
  readonly overTabId: TabId | null;
}

/**
 * Coordinates direct pointer drag-and-drop for Tabs (horizontal strip reorder)
 * with a 5px activation threshold and `Keymap` Esc cancellation.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceDragService {
  private readonly tabs = inject(Tabs);
  private readonly keymap = inject(Keymap);
  private readonly destroyRef = inject(DestroyRef);

  private readonly tabItems = new Set<TabDragRegistration>();

  private pending: PendingTabDrag | null = null;
  private listenersAttached = false;
  private suppressClick = false;

  private readonly _activeDrag = signal<ActiveTabDrag | null>(null);

  readonly tabDropTarget = computed((): TabDropTarget | null => {
    const drag = this._activeDrag();
    if (drag === null || drag.overTabId === null || drag.overTabId === drag.tabId) {
      return null;
    }
    return { projectId: drag.projectId, fromTabId: drag.tabId, overTabId: drag.overTabId };
  });

  readonly draggingTabId = computed((): TabId | null => this._activeDrag()?.tabId ?? null);

  private readonly handlePointerMove = (event: PointerEvent): void => this.onPointerMove(event);
  private readonly handlePointerUp = (event: PointerEvent): void => this.onPointerUp(event);
  private readonly handlePointerCancel = (event: PointerEvent): void => this.onPointerCancel(event);

  constructor() {
    this.keymap.registerEscape({
      layer: 'menu',
      when: () => this._activeDrag() !== null,
      run: () => this.cancel(),
      destroyRef: this.destroyRef,
    });
    this.destroyRef.onDestroy(() => this.detachListeners());
  }

  /** Registers a `TabStrip` item element for horizontal reorder hit-testing and returns an unregister callback. */
  registerTab(entry: TabDragRegistration): () => void {
    this.tabItems.add(entry);
    return () => this.tabItems.delete(entry);
  }

  /** Begins tracking a potential Tab drag on `pointerdown` (activates past `5px` horizontal movement). */
  beginTabDrag(options: {
    readonly pointerId: number | null;
    readonly clientX: number;
    readonly clientY: number;
    readonly projectId: ProjectId;
    readonly tabId: TabId;
  }): void {
    this.suppressClick = false;
    this.pending = {
      pointerId: options.pointerId,
      startX: options.clientX,
      startY: options.clientY,
      projectId: options.projectId,
      tabId: options.tabId,
    };
    this._activeDrag.set(null);
    this.attachListeners();
  }

  /** Returns `true` once if a drag just completed and its trailing `click` should be ignored. */
  consumeSuppressedClick(): boolean {
    if (!this.suppressClick) return false;
    this.suppressClick = false;
    return true;
  }

  /** Cancels any pending or active drag without mutating workspace layout. */
  cancel(): void {
    this.pending = null;
    this._activeDrag.set(null);
    this.detachListeners();
  }

  private matchesPointer(event: PointerEvent): boolean {
    if (this.pending === null) return false;
    return (
      this.pending.pointerId === null ||
      typeof event.pointerId !== 'number' ||
      event.pointerId === this.pending.pointerId
    );
  }

  private onPointerMove(event: PointerEvent): void {
    if (!this.matchesPointer(event) || this.pending === null) return;
    const pending = this.pending;
    let active = this._activeDrag();

    if (active === null) {
      const dx = event.clientX - pending.startX;
      if (Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      active = {
        projectId: pending.projectId,
        tabId: pending.tabId,
        overTabId: null,
      };
    }

    event.preventDefault();
    const overTabId = this.hitTestTab(active.projectId, event.clientX);
    this._activeDrag.set({ ...active, overTabId });
  }

  private onPointerUp(event: PointerEvent): void {
    if (!this.matchesPointer(event)) return;
    const active = this._activeDrag();
    this.pending = null;
    this._activeDrag.set(null);
    this.detachListeners();

    if (active === null) return;

    this.suppressClick = true;
    queueMicrotask(() => {
      this.suppressClick = false;
    });

    const overTabId = this.hitTestTab(active.projectId, event.clientX) ?? active.overTabId;
    if (overTabId !== null && overTabId !== active.tabId) {
      this.tabs.reorderTabs(active.projectId, active.tabId, overTabId);
    }
  }

  private onPointerCancel(event: PointerEvent): void {
    if (!this.matchesPointer(event)) return;
    this.cancel();
  }

  private hitTestTab(projectId: ProjectId, clientX: number): TabId | null {
    const measured: Array<{ readonly tabId: TabId; readonly rect: DOMRect }> = [];
    for (const entry of this.tabItems) {
      if (entry.projectId() !== projectId) continue;
      const rect = entry.element.getBoundingClientRect();
      if (rect.width <= 0) continue;
      measured.push({ tabId: entry.tabId(), rect });
    }
    if (measured.length === 0) return null;
    measured.sort((a, b) => a.rect.left - b.rect.left);

    for (const item of measured) {
      if (clientX >= item.rect.left && clientX <= item.rect.right) return item.tabId;
    }
    const first = measured[0];
    const last = measured.at(-1);
    if (first !== undefined && clientX < first.rect.left) return first.tabId;
    if (last !== undefined && clientX > last.rect.right) return last.tabId;

    let closest: TabId | null = null;
    let minDistance = Infinity;
    for (const item of measured) {
      const center = item.rect.left + item.rect.width / 2;
      const distance = Math.abs(clientX - center);
      if (distance < minDistance) {
        minDistance = distance;
        closest = item.tabId;
      }
    }
    return closest;
  }

  private attachListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
  }

  private detachListeners(): void {
    if (!this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
  }
}
