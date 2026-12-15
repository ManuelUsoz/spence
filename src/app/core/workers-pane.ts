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

/**
 * The component that renders a Session's Workers right-hand side pane.
 * Features never import each other, so the shell renders whatever `app.config.ts` provides here.
 */
export const WORKERS_PANE_VIEW = new InjectionToken<Type<unknown> | null>('WORKERS_PANE_VIEW', {
  providedIn: 'root',
  factory: () => null,
});

/**
 * Per-Session open/closed state for the right-hand **Workers** side pane.
 *
 * - Closed by default for every Session.
 * - Shares the Tab right-hand pane slot with **Browser** and **Flow**: opening Workers closes
 *   Browser and Flow, and opening Browser or Flow closes Workers.
 */
@Injectable({ providedIn: 'root' })
export class WorkersPaneState {
  private readonly browser = inject(BrowserPaneState);
  private readonly flow = inject(FlowPaneState);
  private readonly _openBySession = signal<ReadonlyMap<SessionId, boolean>>(new Map());
  private readonly _focusedWorkerBySession = signal<ReadonlyMap<SessionId, SessionId | null>>(
    new Map(),
  );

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
  }

  isOpen(sessionId: SessionId | null): boolean {
    if (sessionId === null) return false;
    return this._openBySession().get(sessionId) ?? false;
  }

  focusedWorkerId(sessionId: SessionId | null): SessionId | null {
    if (sessionId === null) return null;
    return this._focusedWorkerBySession().get(sessionId) ?? null;
  }

  open(sessionId: SessionId, focusedWorkerId?: SessionId): void {
    this.setOpen(sessionId, true);
    if (focusedWorkerId !== undefined) {
      this._focusedWorkerBySession.update((prev) => {
        const next = new Map(prev);
        next.set(sessionId, focusedWorkerId);
        return next;
      });
    }
    if (this.browser.isOpen(sessionId)) {
      void this.browser.setOpen(sessionId, false);
    }
    if (this.flow.isOpen(sessionId)) {
      this.flow.close(sessionId, { restoreComposerFocus: false });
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
