import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';

/**
 * The OS family the window frame is drawn for. `darwin` keeps the native traffic lights inside the topbar, the
 * others draw their own window controls; any other Node platform reads as `other`.
 */
export const WindowPlatform = Schema.Literals(['darwin', 'win32', 'linux', 'other']);
export type WindowPlatform = typeof WindowPlatform.Type;

/** The frame of the window that asks: its platform and whether it fills the screen (maximized or full screen). */
export const WindowState = Schema.Struct({
  platform: WindowPlatform,
  maximized: Schema.Boolean,
}).annotate({ identifier: 'WindowState' });
export type WindowState = typeof WindowState.Type;

/**
 * The app draws its own title bar (the topbar); these act on the native window behind it. `Window.close` closes it
 * the way the native close button does, so quitting still confirms. `Window.changes` emits the current state first,
 * then on every maximize, restore and full-screen change.
 */
export const WindowRpcs = RpcGroup.make(
  Rpc.make('Window.minimize'),
  Rpc.make('Window.toggleMaximize'),
  Rpc.make('Window.close'),
  Rpc.make('Window.state', { success: WindowState }),
  Rpc.make('Window.changes', { success: WindowState, stream: true }),
);
