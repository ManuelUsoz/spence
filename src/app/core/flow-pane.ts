import {
  InjectionToken,
  Injectable,
  type Type,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { PermissionRequestId, SessionId, TurnId } from '../../shared/sessions/sessions.rpc';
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
 * The component that renders a Step's structured details (`step`, `prefix`, `live`) inside the Flow Step inspector.
 * Provided by `app.config.ts` so `features/flow` never imports `features/session`.
 */
export const STEP_DETAILS_VIEW = new InjectionToken<Type<unknown> | null>('STEP_DETAILS_VIEW', {
  providedIn: 'root',
  factory: () => null,
});

export type FlowViewMode = 'timeline' | 'flamegraph';

export interface PermissionJumpRequest {
  readonly sessionId: SessionId;
  readonly permissionId: PermissionRequestId;
  readonly seq: number;
}

export interface RewindRequest {
  readonly sessionId: SessionId;
  readonly turnId: TurnId;
  readonly seq: number;
}

export interface ThreadJumpRequest {
  readonly sessionId: SessionId;
  readonly turnId: TurnId;
  readonly seq: number;
}

export interface FlowFocusRequest {
  readonly sessionId: SessionId;
  readonly pillId: string | null;
  readonly seq: number;
}

export interface ComposerFocusRequest {
  readonly sessionId: SessionId;
  readonly seq: number;
}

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
  private readonly _turnBySession = signal<ReadonlyMap<SessionId, TurnId>>(new Map());
  private readonly _viewModeBySession = signal<ReadonlyMap<SessionId, FlowViewMode>>(new Map());
  private readonly _followLiveBySession = signal<ReadonlyMap<SessionId, boolean>>(new Map());
  private readonly _permissionJump = signal<PermissionJumpRequest | null>(null);
  private readonly _rewindRequest = signal<RewindRequest | null>(null);
  private readonly _threadJump = signal<ThreadJumpRequest | null>(null);
  private readonly _flowFocus = signal<FlowFocusRequest | null>(null);
  private readonly _composerFocus = signal<ComposerFocusRequest | null>(null);
  private _jumpSeq = 0;

  readonly openSessions = this._openBySession.asReadonly();
  readonly permissionJumpRequest = this._permissionJump.asReadonly();
  readonly rewindRequest = this._rewindRequest.asReadonly();
  readonly threadJumpRequest = this._threadJump.asReadonly();
  readonly flowFocusRequest = this._flowFocus.asReadonly();
  readonly composerFocusRequest = this._composerFocus.asReadonly();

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

  open(sessionId: SessionId, options?: { readonly focus?: boolean }): void {
    this.setOpen(sessionId, true);
    if (this.browser.isOpen(sessionId)) {
      void this.browser.setOpen(sessionId, false);
    }
    if (options?.focus === true) {
      this.requestFlowFocus(sessionId, null);
    }
  }

  close(sessionId: SessionId, options?: { readonly restoreComposerFocus?: boolean }): void {
    const wasOpen = this.isOpen(sessionId);
    this.setOpen(sessionId, false);
    if (wasOpen && options?.restoreComposerFocus !== false) {
      this.requestComposerFocus(sessionId);
    }
  }

  toggle(sessionId: SessionId, options?: { readonly focus?: boolean }): void {
    if (this.isOpen(sessionId)) {
      this.close(sessionId);
    } else {
      this.open(sessionId, options);
    }
  }

  switchToBrowser(sessionId: SessionId): void {
    this.close(sessionId, { restoreComposerFocus: false });
    void this.browser.setOpen(sessionId, true);
  }

  selectedTurnId(sessionId: SessionId | null): TurnId | null {
    if (sessionId === null) return null;
    return this._turnBySession().get(sessionId) ?? null;
  }

  viewMode(sessionId: SessionId | null): FlowViewMode {
    if (sessionId === null) return 'timeline';
    return this._viewModeBySession().get(sessionId) ?? 'timeline';
  }

  setViewMode(sessionId: SessionId, mode: FlowViewMode): void {
    this._viewModeBySession.update((map) => {
      if ((map.get(sessionId) ?? 'timeline') === mode) return map;
      const next = new Map(map);
      next.set(sessionId, mode);
      return next;
    });
  }

  openTurn(
    sessionId: SessionId,
    turnId: TurnId,
    options?: { readonly followLive?: boolean; readonly focus?: boolean },
  ): void {
    this.open(sessionId);
    this._turnBySession.update((map) => {
      if (map.get(sessionId) === turnId) return map;
      const next = new Map(map);
      next.set(sessionId, turnId);
      return next;
    });
    this.setFollowLive(sessionId, options?.followLive ?? false);
    if (options?.focus !== false) {
      this.requestFlowFocus(sessionId, null);
    }
  }

  backToSession(sessionId: SessionId, options?: { readonly focusTurn?: boolean }): void {
    const prevTurnId = this._turnBySession().get(sessionId) ?? null;
    this._turnBySession.update((map) => {
      if (!map.has(sessionId)) return map;
      const next = new Map(map);
      next.delete(sessionId);
      return next;
    });
    this.setFollowLive(sessionId, false);
    if (options?.focusTurn === true) {
      this.requestFlowFocus(sessionId, prevTurnId);
    }
  }

  isFollowLive(sessionId: SessionId | null): boolean {
    if (sessionId === null) return false;
    return this._followLiveBySession().get(sessionId) ?? false;
  }

  setFollowLive(sessionId: SessionId, follow: boolean): void {
    this._followLiveBySession.update((map) => {
      if ((map.get(sessionId) ?? false) === follow) return map;
      const next = new Map(map);
      next.set(sessionId, follow);
      return next;
    });
  }

  requestJumpToPermission(sessionId: SessionId, permissionId: PermissionRequestId): void {
    this._jumpSeq += 1;
    this._permissionJump.set({ sessionId, permissionId, seq: this._jumpSeq });
  }

  requestRewind(sessionId: SessionId, turnId: TurnId): void {
    this._jumpSeq += 1;
    this._rewindRequest.set({ sessionId, turnId, seq: this._jumpSeq });
  }

  requestJumpToThread(sessionId: SessionId, turnId: TurnId): void {
    this._jumpSeq += 1;
    this._threadJump.set({ sessionId, turnId, seq: this._jumpSeq });
  }

  requestFlowFocus(sessionId: SessionId, pillId: string | null = null): void {
    this._jumpSeq += 1;
    this._flowFocus.set({ sessionId, pillId, seq: this._jumpSeq });
  }

  requestComposerFocus(sessionId: SessionId): void {
    this._jumpSeq += 1;
    this._composerFocus.set({ sessionId, seq: this._jumpSeq });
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
