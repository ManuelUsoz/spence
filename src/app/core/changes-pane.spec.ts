import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Stream } from 'effect';
import { describe, expect, it } from 'vitest';
import {
  BROWSER_DEFAULT_WIDTH,
  BrowserRpcs,
  type BrowserState,
} from '../../shared/browser/browser.rpc';
import { SessionId } from '../../shared/sessions/sessions.rpc';
import { BrowserPaneState } from './browser-pane';
import { ChangesPaneState } from './changes-pane';
import { makeDesktopTestLayer } from './desktop-layers';
import { DESKTOP_LAYER } from './effect-runtime';
import { FlowPaneState } from './flow-pane';
import { WorkersPaneState } from './workers-pane';

const s1 = SessionId.make('s-1');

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

describe('ChangesPaneState', () => {
  it('toggles per-Session state and stays mutually exclusive with Workers, Flow, and Browser', async () => {
    const layer = makeDesktopTestLayer(
      Layer.mergeAll(
        BrowserRpcs.toLayerHandler('Browser.events', () => Stream.empty),
        BrowserRpcs.toLayerHandler('Browser.setOpen', ({ sessionId, open }) =>
          Effect.succeed(makeBrowserState(sessionId, { open })),
        ),
      ),
    );

    TestBed.configureTestingModule({
      providers: [{ provide: DESKTOP_LAYER, useValue: layer }],
    });

    const changes = TestBed.inject(ChangesPaneState);
    const workers = TestBed.inject(WorkersPaneState);
    const flow = TestBed.inject(FlowPaneState);
    const browser = TestBed.inject(BrowserPaneState);

    expect(changes.isOpen(s1)).toBe(false);
    expect(changes.isOpen(null)).toBe(false);

    changes.toggle(s1);
    expect(changes.isOpen(s1)).toBe(true);

    // Opening Workers closes Changes.
    workers.open(s1);
    TestBed.flushEffects();
    expect(workers.isOpen(s1)).toBe(true);
    expect(changes.isOpen(s1)).toBe(false);

    // Opening Changes closes Workers.
    changes.open(s1);
    TestBed.flushEffects();
    expect(changes.isOpen(s1)).toBe(true);
    expect(workers.isOpen(s1)).toBe(false);

    // Opening Flow closes Changes.
    flow.open(s1);
    TestBed.flushEffects();
    expect(flow.isOpen(s1)).toBe(true);
    expect(changes.isOpen(s1)).toBe(false);

    // Opening Changes closes Flow.
    changes.open(s1);
    TestBed.flushEffects();
    expect(changes.isOpen(s1)).toBe(true);
    expect(flow.isOpen(s1)).toBe(false);

    // Opening Browser closes Changes.
    await browser.setOpen(s1, true);
    TestBed.flushEffects();
    expect(browser.isOpen(s1)).toBe(true);
    expect(changes.isOpen(s1)).toBe(false);

    changes.toggle(s1);
    expect(changes.isOpen(s1)).toBe(true);
    changes.toggle(s1);
    expect(changes.isOpen(s1)).toBe(false);
  });
});
