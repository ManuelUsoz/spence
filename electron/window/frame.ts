import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import type { WindowPlatform } from '../../src/shared/window/window.rpc';

/** Node's platform as the window frame sees it. */
export const windowPlatform = (platform: NodeJS.Platform): WindowPlatform =>
  platform === 'darwin' || platform === 'win32' || platform === 'linux' ? platform : 'other';

/**
 * Frame options for the main window: the topbar is the title bar. macOS keeps its traffic lights, set inside the
 * topbar; Windows hides the title bar but keeps the native resize border, shadow and snap; Linux goes frameless.
 * The renderer draws minimize, maximize and close on all but macOS.
 */
export const frameOptions = (platform: WindowPlatform): BrowserWindowConstructorOptions => {
  switch (platform) {
    case 'darwin':
      // Vertically centred in the 44px topbar (`--topbar-height`).
      return { titleBarStyle: 'hidden', trafficLightPosition: { x: 16, y: 15 } };
    case 'win32':
      return { titleBarStyle: 'hidden' };
    case 'linux':
    case 'other':
      return { frame: false };
  }
};

/** What the Window handlers need from the native window; `fromBrowserWindow` adapts Electron's. */
export interface ControlledWindow {
  /** Whether it fills the screen: maximized or full screen. */
  readonly isMaximized: () => boolean;
  readonly minimize: () => void;
  readonly toggleMaximize: () => void;
  /** The native close: the window's `close` handler still runs (and with it the quit confirm). */
  readonly close: () => void;
  /** Calls `listener` on every maximize, restore and full-screen change; returns the unsubscribe. */
  readonly onFrameChange: (listener: () => void) => () => void;
}

export const fromBrowserWindow = (win: BrowserWindow): ControlledWindow => ({
  isMaximized: () => win.isMaximized() || win.isFullScreen(),
  minimize: () => win.minimize(),
  toggleMaximize: () => {
    if (win.isFullScreen()) win.setFullScreen(false);
    else if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  },
  close: () => win.close(),
  onFrameChange: (listener) => {
    win.on('maximize', listener);
    win.on('unmaximize', listener);
    win.on('enter-full-screen', listener);
    win.on('leave-full-screen', listener);
    return () => {
      if (win.isDestroyed()) return;
      win.off('maximize', listener);
      win.off('unmaximize', listener);
      win.off('enter-full-screen', listener);
      win.off('leave-full-screen', listener);
    };
  },
});

let controlled: ControlledWindow | null = null;

/** Registers or clears the main window the Window handlers act on (one window serves the RPC port at a time). */
export const setControlledWindow = (win: BrowserWindow | null): void => {
  controlled = win === null ? null : fromBrowserWindow(win);
};

/** The main window the Window handlers act on, if one is open. */
export const controlledWindow = (): ControlledWindow | null => controlled;
