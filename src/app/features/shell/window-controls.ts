import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { Effect, Schedule, Stream } from 'effect';
import type { WindowState } from '../../../shared/window/window.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { EffectRuntime } from '../../core/effect-runtime';

const followWindow = (onChange: (state: WindowState) => void) =>
  Effect.gen(function* () {
    const api = yield* DesktopApi;
    yield* api['Window.changes']().pipe(
      Stream.runForEach((state) => Effect.sync(() => onChange(state))),
    );
  }).pipe(Effect.retry(Schedule.spaced('1 second')));

const windowAction = Effect.fnUntraced(function* (
  tag: 'Window.minimize' | 'Window.toggleMaximize' | 'Window.close',
) {
  const api = yield* DesktopApi;
  yield* api[tag]();
});

/**
 * The native window behind the topbar, as main reports it: its platform and whether it fills the screen. `null` until
 * main first answers, so nothing platform-specific (controls, traffic-light room) shows before it is known.
 */
@Injectable({ providedIn: 'root' })
export class WindowFrame {
  private readonly runtime = inject(EffectRuntime);
  private readonly aborts = new AbortController();
  private readonly _state = signal<WindowState | null>(null);

  readonly state = this._state.asReadonly();
  /** macOS keeps its native traffic lights at the topbar's left end; the app draws no controls there. */
  readonly nativeControls = computed(() => this._state()?.platform === 'darwin');
  /** Whether the app draws minimize, maximize and close (every platform but macOS, once known). */
  readonly drawsControls = computed(() => {
    const state = this._state();
    return state !== null && state.platform !== 'darwin';
  });
  readonly maximized = computed(() => this._state()?.maximized ?? false);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.aborts.abort());
    void this.runtime.run(
      followWindow((state) => this._state.set(state)),
      { signal: this.aborts.signal },
    );
  }

  minimize(): void {
    void this.runtime.run(windowAction('Window.minimize'), { signal: this.aborts.signal });
  }

  toggleMaximize(): void {
    void this.runtime.run(windowAction('Window.toggleMaximize'), { signal: this.aborts.signal });
  }

  /** Closes the window as its native close button would, so quitting still asks first when it must. */
  close(): void {
    void this.runtime.run(windowAction('Window.close'), { signal: this.aborts.signal });
  }
}

/** Minimize, maximize/restore and close at the topbar's right end, drawn by the app outside macOS. */
@Component({
  selector: 'app-window-controls',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (frame.drawsControls()) {
      <div
        data-testid="window-controls"
        class="text-muted-foreground ml-3 flex shrink-0 items-center gap-0.5"
      >
        <button
          type="button"
          data-testid="window-minimize"
          class="hover:bg-accent hover:text-foreground focus-visible:ring-ring flex h-8 w-9 items-center justify-center rounded-lg bg-transparent outline-none focus-visible:ring-2"
          aria-label="Minimize"
          i18n-aria-label
          (click)="frame.minimize()"
        >
          <svg
            class="size-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M4 12h16" />
          </svg>
        </button>
        <button
          type="button"
          data-testid="window-maximize"
          class="hover:bg-accent hover:text-foreground focus-visible:ring-ring flex h-8 w-9 items-center justify-center rounded-lg bg-transparent outline-none focus-visible:ring-2"
          [attr.aria-label]="maximizeLabel()"
          (click)="frame.toggleMaximize()"
        >
          <svg
            class="size-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            @if (frame.maximized()) {
              <rect data-testid="window-restore-icon" x="4" y="8" width="12" height="12" rx="2" />
              <path d="M8 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2" />
            } @else {
              <rect data-testid="window-maximize-icon" x="4" y="4" width="16" height="16" rx="2" />
            }
          </svg>
        </button>
        <button
          type="button"
          data-testid="window-close"
          class="hover:bg-destructive focus-visible:ring-ring flex h-8 w-9 items-center justify-center rounded-lg bg-transparent outline-none hover:text-white focus-visible:ring-2"
          aria-label="Close"
          i18n-aria-label
          (click)="frame.close()"
        >
          <svg
            class="size-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
    }
  `,
})
export class WindowControls {
  protected readonly frame = inject(WindowFrame);

  protected readonly maximizeLabel = computed(() =>
    this.frame.maximized() ? $localize`Restore` : $localize`Maximize`,
  );
}
