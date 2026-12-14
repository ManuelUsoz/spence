import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { Effect, Exit } from 'effect';
import {
  DEFAULT_VIEW_MODE,
  type Settings,
  type ViewMode,
} from '../../shared/settings/settings.rpc';
import { DesktopApi } from './desktop-api';
import { EffectRuntime } from './effect-runtime';

const getSettings = Effect.fnUntraced(function* () {
  const api = yield* DesktopApi;
  return yield* api['Settings.get']();
});

/**
 * Reactive Session view mode (`chat` or `flow`).
 * Reads `Settings.get` once at startup and stays live as `SettingsStore` commits updates.
 */
@Injectable({ providedIn: 'root' })
export class ViewModeState {
  private readonly runtime = inject(EffectRuntime);
  private readonly aborts = new AbortController();

  private readonly _mode = signal<ViewMode>(DEFAULT_VIEW_MODE);

  readonly mode = this._mode.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.aborts.abort());
    void this.runtime.run(getSettings(), { signal: this.aborts.signal }).then((exit) => {
      if (Exit.isSuccess(exit)) this.applySettings(exit.value);
    });
  }

  /** Syncs the active view mode from loaded or updated `Settings`. */
  applySettings(settings: Pick<Settings, 'viewMode'>): void {
    if (settings.viewMode !== undefined) {
      this._mode.set(settings.viewMode);
    }
  }
}
