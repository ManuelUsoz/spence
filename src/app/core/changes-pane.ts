import {
  InjectionToken,
  Injectable,
  type Type,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { SessionId } from '../../shared/sessions/sessions.rpc';
import { BrowserPaneState } from './browser-pane';
import { FlowPaneState } from './flow-pane';
import { WorkersPaneState } from './workers-pane';

/**
 * The component that renders a Session's Changes right-hand side pane.
 * Features never import each other, so the shell renders whatever `app.config.ts` provides here.
 */
export const CHANGES_PANE_VIEW = new InjectionToken<Type<unknown> | null>('CHANGES_PANE_VIEW', {
  providedIn: 'root',
  factory: () => null,
});

/**
 * Per-Session open/closed state for the right-hand **Changes** side pane.
 *
 * - Closed by default for every Session.
 * - Shares the Tab right-hand pane slot with **Browser**, **Workers**, and **Flow**: opening
 *   Changes closes the other panes, and opening any of them closes Changes.
 */
@Injectable({ providedIn: 'root' })
export class ChangesPaneState {
  private readonly browser = inject(BrowserPaneState);
  private readonly flow = inject(FlowPaneState);
  private readonly workers = inject(WorkersPaneState);
  private readonly _openBySession = signal<ReadonlyMap<SessionId, boolean>>(new Map());

  readonly openSessions = this._openBySession.asReadonly();

  constructor() {
    effect(() => {
      const states = this.browser.states();
      untracked(() => {
        const current = this._openBySession();
        let changed = false;
        const next = new Map(current);
        for (const [sessionId, state] of states) {
          if (
            current.get(sessionId) === true &&
            (state.open || state.control._tag === 'handoffWaiting')
          ) {
            next.set(sessionId, false);
            changed = true;
          }
        }
        if (changed) {
          this._openBySession.set(next);
        }
      });
    });

    effect(() => {
      const flowOpen = this.flow.openSessions();
      untracked(() => {
        const current = this._openBySession();
        let changed = false;
        const next = new Map(current);
        for (const [sessionId, isFlowOpen] of flowOpen) {
          if (isFlowOpen && current.get(sessionId) === true) {
            next.set(sessionId, false);
            changed = true;
          }
        }
        if (changed) {
          this._openBySession.set(next);
        }
      });
    });

    effect(() => {
      const workersOpen = this.workers.openSessions();
      untracked(() => {
        const current = this._openBySession();
        let changed = false;
        const next = new Map(current);
        for (const [sessionId, isWorkersOpen] of workersOpen) {
          if (isWorkersOpen && current.get(sessionId) === true) {
            next.set(sessionId, false);
            changed = true;
          }
        }
        if (changed) {
          this._openBySession.set(next);
        }
      });
    });
  }

  isOpen(sessionId: SessionId | null): boolean {
    if (sessionId === null) return false;
    return this._openBySession().get(sessionId) ?? false;
  }

  open(sessionId: SessionId): void {
    this.setOpen(sessionId, true);
    if (this.browser.isOpen(sessionId)) {
      void this.browser.setOpen(sessionId, false);
    }
    if (this.flow.isOpen(sessionId)) {
      this.flow.close(sessionId, { restoreComposerFocus: false });
    }
    if (this.workers.isOpen(sessionId)) {
      this.workers.close(sessionId);
    }
  }

  close(sessionId: SessionId): void {
    this.setOpen(sessionId, false);
  }

  toggle(sessionId: SessionId): void {
    if (this.isOpen(sessionId)) {
      this.close(sessionId);
    } else {
      this.open(sessionId);
    }
  }

  private setOpen(sessionId: SessionId, open: boolean): void {
    this._openBySession.update((prev) => {
      if ((prev.get(sessionId) ?? false) === open) return prev;
      const next = new Map(prev);
      next.set(sessionId, open);
      return next;
    });
  }
}
