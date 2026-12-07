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

/**
 * The component that renders a Session's Flow side pane, taking `sessionId` and `canSwitchToBrowser` as inputs.
 * Features never import each other, so the shell renders whatever `app.config.ts` provides here.
 */
export const FLOW_PANE_VIEW = new InjectionToken<Type<unknown> | null>('FLOW_PANE_VIEW', {
  providedIn: 'root',
  factory: () => null,
});

/**
 * Per-Session open/closed state for the unified right-hand **Flow** side pane.
 *
 * - Closed by default for every Session.
 * - Persists per Session across Session and Tab switches.
 * - Shares the Tab right-hand pane slot with **Browser**: opening Flow closes Browser,
 *   opening Browser closes Flow, and a Browser handoff (`handoffWaiting`) auto-switches to Browser.
 */
@Injectable({ providedIn: 'root' })
export class FlowPaneState {
  private readonly browser = inject(BrowserPaneState);
  private readonly _openBySession = signal<ReadonlyMap<SessionId, boolean>>(new Map());

  constructor() {
    effect(() => {
      const states = this.browser.states();
      untracked(() => {
        const current = this._openBySession();
        let changed = false;
        const next = new Map(current);
        for (const [sessionId, state] of states) {
          if (current.get(sessionId) === true) {
            if (state.control._tag === 'handoffWaiting') {
              next.set(sessionId, false);
              changed = true;
              if (!state.open) {
                void this.browser.setOpen(sessionId, true);
              }
            } else if (state.open) {
              next.set(sessionId, false);
              changed = true;
            }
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

  switchToBrowser(sessionId: SessionId): void {
    this.close(sessionId);
    void this.browser.setOpen(sessionId, true);
  }

  private setOpen(sessionId: SessionId, open: boolean): void {
    this._openBySession.update((map) => {
      if ((map.get(sessionId) ?? false) === open) return map;
      const next = new Map(map);
      next.set(sessionId, open);
      return next;
    });
  }
}
