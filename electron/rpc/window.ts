import { Effect, Queue, Stream } from 'effect';
import {
  type WindowPlatform,
  WindowRpcs,
  type WindowState,
} from '../../src/shared/window/window.rpc';
import { type ControlledWindow, controlledWindow, windowPlatform } from '../window/frame';

/**
 * Window handlers over the window `current()` returns (none: the actions do nothing and it reads as not maximized).
 * The renderer that calls is the one in that window: a single window serves the RPC port at a time.
 */
export const makeWindowHandlers = (
  current: () => ControlledWindow | null,
  platform: WindowPlatform,
) => {
  const stateOf = (win: ControlledWindow | null): WindowState => ({
    platform,
    maximized: win?.isMaximized() ?? false,
  });
  const act = (action: (win: ControlledWindow) => void) =>
    Effect.sync(() => {
      const win = current();
      if (win !== null) action(win);
    });

  return WindowRpcs.toLayer({
    'Window.minimize': () => act((win) => win.minimize()),
    'Window.toggleMaximize': () => act((win) => win.toggleMaximize()),
    'Window.close': () => act((win) => win.close()),
    'Window.state': () => Effect.sync(() => stateOf(current())),
    'Window.changes': () =>
      Stream.callback<WindowState>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const win = current();
            Queue.offerUnsafe(queue, stateOf(win));
            if (win === null) {
              Queue.endUnsafe(queue);
              return () => undefined;
            }
            return win.onFrameChange(() => Queue.offerUnsafe(queue, stateOf(win)));
          }),
          (unsubscribe) => Effect.sync(unsubscribe),
        ),
      ),
  });
};

/** Production: the main window registered by `setControlledWindow`, on this process's platform. */
export const layerWindowHandlers = makeWindowHandlers(
  controlledWindow,
  windowPlatform(process.platform),
);
