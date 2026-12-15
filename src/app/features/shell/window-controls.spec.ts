import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Queue, Stream } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WindowRpcs, type WindowState } from '../../../shared/window/window.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { WindowControls, WindowFrame } from './window-controls';

type Call = 'minimize' | 'toggleMaximize' | 'close';

/** Window handlers that record the actions and serve `changes` from a queue the test feeds. */
const makeHarness = () => {
  const calls: Array<Call> = [];
  const states = Effect.runSync(Queue.unbounded<WindowState>());
  const layer = makeDesktopTestLayer(
    Layer.mergeAll(
      WindowRpcs.toLayerHandler('Window.minimize', () =>
        Effect.sync(() => void calls.push('minimize')),
      ),
      WindowRpcs.toLayerHandler('Window.toggleMaximize', () =>
        Effect.sync(() => void calls.push('toggleMaximize')),
      ),
      WindowRpcs.toLayerHandler('Window.close', () => Effect.sync(() => void calls.push('close'))),
      WindowRpcs.toLayerHandler('Window.changes', () => Stream.fromQueue(states)),
    ),
  );
  const emit = (state: WindowState) => Queue.offerUnsafe(states, state);
  return { calls, emit, layer };
};

const render = (layer: ReturnType<typeof makeDesktopTestLayer>) => {
  TestBed.configureTestingModule({
    imports: [WindowControls],
    providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
  });
  const fixture = TestBed.createComponent(WindowControls);
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
};

describe('WindowControls', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('calls the matching Window RPC for each button', async () => {
    const { calls, emit, layer } = makeHarness();
    const { fixture, host } = render(layer);
    emit({ platform: 'win32', maximized: false });

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.querySelector('[data-testid="window-controls"]')).not.toBeNull();
    });

    host.querySelector<HTMLButtonElement>('[data-testid="window-minimize"]')?.click();
    host.querySelector<HTMLButtonElement>('[data-testid="window-maximize"]')?.click();
    host.querySelector<HTMLButtonElement>('[data-testid="window-close"]')?.click();

    await vi.waitFor(() => expect(calls).toEqual(['minimize', 'toggleMaximize', 'close']));
  });

  it('swaps Maximize for Restore while the window is maximized', async () => {
    const { emit, layer } = makeHarness();
    const { fixture, host } = render(layer);
    const maximize = () => host.querySelector('[data-testid="window-maximize"]');

    emit({ platform: 'linux', maximized: false });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(maximize()?.getAttribute('aria-label')).toBe('Maximize');
      expect(host.querySelector('[data-testid="window-maximize-icon"]')).not.toBeNull();
    });

    emit({ platform: 'linux', maximized: true });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(maximize()?.getAttribute('aria-label')).toBe('Restore');
      expect(host.querySelector('[data-testid="window-restore-icon"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="window-maximize-icon"]')).toBeNull();
    });
  });

  it('draws no controls on macOS, which keeps its traffic lights', async () => {
    const { emit, layer } = makeHarness();
    const { fixture, host } = render(layer);
    emit({ platform: 'darwin', maximized: false });

    const frame = TestBed.inject(WindowFrame);
    await vi.waitFor(() => expect(frame.state()?.platform).toBe('darwin'));
    fixture.detectChanges();
    expect(frame.nativeControls()).toBe(true);
    expect(host.querySelector('[data-testid="window-controls"]')).toBeNull();
  });
});
