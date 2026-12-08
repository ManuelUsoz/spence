import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Queue, Stream } from 'effect';
import { describe, expect, it } from 'vitest';
import {
  BROWSER_DEFAULT_WIDTH,
  BrowserRpcs,
  PageId,
  type BrowserEvent,
  type BrowserState,
} from '../../shared/browser/browser.rpc';
import { PermissionRequestId, SessionId, TurnId } from '../../shared/sessions/sessions.rpc';
import { BrowserPaneState } from './browser-pane';
import { makeDesktopTestLayer } from './desktop-layers';
import { DESKTOP_LAYER } from './effect-runtime';
import { FlowPaneState } from './flow-pane';

const s1 = SessionId.make('s-1');
const s2 = SessionId.make('s-2');

const makeBrowserState = (
  sessionId: SessionId,
  overrides: Partial<BrowserState> = {},
): BrowserState => ({
  sessionId,
  open: false,
  width: BROWSER_DEFAULT_WIDTH,
  pages: [],
  activePageId: null,
  control: { _tag: 'idle' },
  pickerActive: false,
  occluded: false,
  ...overrides,
});

describe('FlowPaneState', () => {
  it('starts closed by default, persists open state per Session, and auto-switches to Browser on handoff', async () => {
    let emitBrowserEvent!: (event: BrowserEvent) => void;
    const browserStream = Stream.callback<BrowserEvent>((queue) =>
      Effect.sync(() => {
        emitBrowserEvent = (event) => {
          Queue.offerUnsafe(queue, event);
        };
      }),
    );

    const openCalls: Array<{ sessionId: SessionId; open: boolean }> = [];
    const layer = makeDesktopTestLayer(
      Layer.mergeAll(
        BrowserRpcs.toLayerHandler('Browser.events', () => browserStream),
        BrowserRpcs.toLayerHandler('Browser.setOpen', ({ sessionId, open }) => {
          openCalls.push({ sessionId, open });
          return Effect.succeed(makeBrowserState(sessionId, { open }));
        }),
      ),
    );

    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });

    const flow = TestBed.inject(FlowPaneState);
    const browser = TestBed.inject(BrowserPaneState);
    TestBed.flushEffects();

    // Closed by default
    expect(flow.isOpen(s1)).toBe(false);
    expect(flow.isOpen(s2)).toBe(false);

    // Persists per Session
    flow.toggle(s1);
    expect(flow.isOpen(s1)).toBe(true);
    expect(flow.isOpen(s2)).toBe(false);

    // Browser handoff auto-switches from Flow to Browser
    emitBrowserEvent({
      _tag: 'State',
      state: makeBrowserState(s1, {
        open: false,
        control: { _tag: 'handoffWaiting', pageId: PageId.make('p-1'), reason: 'Login required' },
      }),
    });
    await new Promise((r) => setTimeout(r, 20));
    TestBed.flushEffects();

    expect(flow.isOpen(s1)).toBe(false);
    expect(openCalls.some((c) => c.sessionId === s1 && c.open === true)).toBe(true);
    expect(browser).toBeDefined();
  });

  it('tracks Turn drill-down, followLive, and permission jump requests per Session', () => {
    const layer = makeDesktopTestLayer(
      BrowserRpcs.toLayerHandler('Browser.events', () => Stream.empty),
    );
    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });

    const flow = TestBed.inject(FlowPaneState);
    const t1 = TurnId.make('t-1');
    const p1 = PermissionRequestId.make('perm-1');

    expect(flow.selectedTurnId(s1)).toBeNull();
    expect(flow.isFollowLive(s1)).toBe(false);

    flow.openTurn(s1, t1, { followLive: true });
    expect(flow.isOpen(s1)).toBe(true);
    expect(flow.selectedTurnId(s1)).toBe(t1);
    expect(flow.isFollowLive(s1)).toBe(true);
    expect(flow.selectedTurnId(s2)).toBeNull();

    flow.setFollowLive(s1, false);
    expect(flow.isFollowLive(s1)).toBe(false);

    flow.requestJumpToPermission(s1, p1);
    expect(flow.permissionJumpRequest()).toEqual({
      sessionId: s1,
      permissionId: p1,
      seq: expect.any(Number),
    });

    flow.backToSession(s1);
    expect(flow.selectedTurnId(s1)).toBeNull();
    expect(flow.isFollowLive(s1)).toBe(false);
  });
});
