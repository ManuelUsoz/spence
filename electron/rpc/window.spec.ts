import { describe, expect, it } from '@effect/vitest';
import { Effect, Fiber, Stream } from 'effect';
import { RpcTest } from 'effect/rpc';
import { WindowRpcs, type WindowState } from '../../src/shared/window/window.rpc';
import { type ControlledWindow, frameOptions, windowPlatform } from '../window/frame';
import { makeWindowHandlers } from './window';

/** A window that records what it was asked and lets the test flip its maximized state. */
const makeFakeWindow = () => {
  const calls: Array<string> = [];
  const listeners = new Set<() => void>();
  let maximized = false;
  const win: ControlledWindow = {
    isMaximized: () => maximized,
    minimize: () => void calls.push('minimize'),
    toggleMaximize: () => {
      calls.push('toggleMaximize');
      maximized = !maximized;
      for (const listener of listeners) listener();
    },
    close: () => void calls.push('close'),
    onFrameChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { win, calls, listeners };
};

const clientFor = (current: () => ControlledWindow | null) =>
  RpcTest.makeClient(WindowRpcs).pipe(Effect.provide(makeWindowHandlers(current, 'win32')));

describe('Window handlers', () => {
  it.effect('act on the current window, closing it the native way', () =>
    Effect.gen(function* () {
      const fake = makeFakeWindow();
      const client = yield* clientFor(() => fake.win);
      yield* client['Window.minimize']();
      yield* client['Window.toggleMaximize']();
      yield* client['Window.close']();
      expect(fake.calls).toEqual(['minimize', 'toggleMaximize', 'close']);
      expect(yield* client['Window.state']()).toEqual({ platform: 'win32', maximized: true });
    }).pipe(Effect.scoped),
  );

  it.effect('do nothing without a window, which reads as not maximized', () =>
    Effect.gen(function* () {
      const client = yield* clientFor(() => null);
      yield* client['Window.close']();
      expect(yield* client['Window.state']()).toEqual({ platform: 'win32', maximized: false });
      const states = yield* Stream.runCollect(client['Window.changes']());
      expect(states).toEqual([{ platform: 'win32', maximized: false }]);
    }).pipe(Effect.scoped),
  );

  it.effect('stream the current state, then every frame change, and unsubscribe when done', () =>
    Effect.gen(function* () {
      const fake = makeFakeWindow();
      const client = yield* clientFor(() => fake.win);
      const fiber = yield* client['Window.changes']().pipe(
        Stream.take(3),
        Stream.runCollect,
        Effect.forkChild,
      );
      // Flip the window only once the stream listens.
      yield* Effect.yieldNow.pipe(
        Effect.repeat({ until: () => fake.listeners.size === 1, times: 1000 }),
      );
      expect(fake.listeners.size).toBe(1);
      yield* client['Window.toggleMaximize']();
      yield* client['Window.toggleMaximize']();
      const states: ReadonlyArray<WindowState> = yield* Fiber.join(fiber);
      expect(states.map((state) => state.maximized)).toEqual([false, true, false]);
      yield* Effect.yieldNow.pipe(
        Effect.repeat({ until: () => fake.listeners.size === 0, times: 100 }),
      );
      expect(fake.listeners.size).toBe(0);
    }).pipe(Effect.scoped),
  );
});

describe('frameOptions', () => {
  it('keeps the traffic lights on macOS and drops the native title bar elsewhere', () => {
    expect(frameOptions('darwin')).toMatchObject({ titleBarStyle: 'hidden' });
    expect(frameOptions('darwin')).not.toHaveProperty('frame');
    expect(frameOptions('win32')).toEqual({ titleBarStyle: 'hidden' });
    expect(frameOptions('linux')).toEqual({ frame: false });
  });

  it('reads an unknown platform as other', () => {
    expect(windowPlatform('freebsd')).toBe('other');
    expect(windowPlatform('darwin')).toBe('darwin');
  });
});
