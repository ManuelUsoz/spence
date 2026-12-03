import { TestBed } from '@angular/core/testing';
import { Effect, Layer, Stream } from 'effect';
import { describe, expect, it } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import {
  DEVICE_SCOPE_HEADER,
  DeviceId,
  DevicesRpcs,
  type DeviceConnection,
} from '../../../shared/devices/devices.rpc';
import { QuotaRpcs, type QuotaSnapshot } from '../../../shared/quota/quota.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { UsagePage } from './usage-page';

const ANTIGRAVITY = AgentId.make('antigravity');
const CLAUDE = AgentId.make('claude');
const CODEX = AgentId.make('codex');
const REMOTE_ONLINE = DeviceId.make('dev-online');
const REMOTE_OFFLINE = DeviceId.make('dev-offline');

const makeDevicesHandlers = (
  connections: ReadonlyArray<DeviceConnection>,
  onConnect?: (id: DeviceId) => void,
) =>
  DevicesRpcs.toLayer({
    'Devices.local': () => Effect.die('unused'),
    'Devices.rename': () => Effect.die('unused'),
    'Devices.setHosting': () => Effect.die('unused'),
    'Devices.watch': () => Stream.empty,
    'Devices.nearby': () => Stream.empty,
    'Devices.startPairing': () => Effect.die('unused'),
    'Devices.cancelPairing': () => Effect.die('unused'),
    'Devices.pair': () => Effect.die('unused'),
    'Devices.check': () => Effect.die('unused'),
    'Devices.connections': () => Stream.concat(Stream.make(connections), Stream.never),
    'Devices.connect': ({ id }) =>
      Effect.sync(() => {
        onConnect?.(id);
      }),
    'Devices.unpair': () => Effect.die('unused'),
    'Devices.viewers': () => Stream.concat(Stream.make([]), Stream.never),
    'Devices.disconnect': () => Effect.die('unused'),
    'Devices.setAllowAgents': () => Effect.die('unused'),
  });

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('UsagePage', () => {
  it('renders installed Agents first, remaining-first hero metric, secondary windows, and not-installed last', async () => {
    const snapshot: QuotaSnapshot = {
      fetchedAt: Date.now(),
      agents: [
        { _tag: 'notInstalled', agentId: CODEX },
        {
          _tag: 'available',
          quota: {
            agentId: ANTIGRAVITY,
            subscriptionLabel: 'Google AI Ultra',
            windows: [
              {
                id: '5h',
                label: '5-hour window',
                scope: { _tag: 'all' },
                usedPercent: 33,
                remainingPercent: 67,
                resetLabel: 'Resets in 2h 15m',
              },
              {
                id: 'gemini-pro',
                label: 'Gemini 2.5 Pro',
                scope: { _tag: 'model', modelId: 'gemini-2.5-pro' },
                usedPercent: 80,
                remainingPercent: 20,
              },
            ],
            extraUsage: {
              enabled: true,
              usedAmount: 4.5,
              limitAmount: 20,
              currency: 'USD',
            },
            fetchedAt: Date.now(),
          },
        },
        {
          _tag: 'noSubscriptionQuota',
          agentId: CLAUDE,
          detail: 'Subscription quota adapter coming soon.',
        },
      ],
    };

    let calls = 0;
    const handlers = QuotaRpcs.toLayer({
      'Quota.snapshot': () =>
        Effect.sync(() => {
          calls += 1;
          return snapshot;
        }),
      'Quota.forAgent': ({ agentId }) => Effect.succeed({ _tag: 'notInstalled' as const, agentId }),
    });

    TestBed.configureTestingModule({
      imports: [UsagePage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(UsagePage);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="usage-device-switcher"]')).toBeNull();
    const cards = Array.from(el.querySelectorAll<HTMLElement>('[data-testid^="quota-card-"]'));
    expect(cards.map((c) => c.getAttribute('data-testid'))).toEqual([
      'quota-card-antigravity',
      'quota-card-claude',
      'quota-card-codex',
    ]);

    expect(
      el.querySelector('[data-testid="quota-remaining-antigravity"]')?.textContent?.trim(),
    ).toBe('67% left');
    expect(el.querySelector('[data-testid="quota-used-antigravity"]')?.textContent?.trim()).toBe(
      '33% used',
    );
    expect(el.textContent).toContain('Google AI Ultra');
    expect(el.textContent).toContain('Gemini 2.5 Pro');
    expect(el.textContent).toContain('$4.50 / $20.00');
    expect(calls).toBe(1);

    // Manual Refresh calls Quota.snapshot with force: true
    el.querySelector<HTMLButtonElement>('[data-testid="usage-refresh"]')?.click();
    await flush();
    fixture.detectChanges();
    expect(calls).toBe(2);
  });

  it('renders updateRequired naming 1.5.22+ and stale-while-error with timestamp, backoff duration, and Retry', async () => {
    const cachedAt = new Date('2026-12-03T14:35:00').getTime();
    const expectedTime = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(cachedAt));
    const snapshot: QuotaSnapshot = {
      fetchedAt: cachedAt,
      agents: [
        {
          _tag: 'updateRequired',
          agentId: ANTIGRAVITY,
          minimumVersion: '1.5.22',
          installedVersion: '1.5.10',
        },
        {
          _tag: 'available',
          quota: {
            agentId: CLAUDE,
            subscriptionLabel: 'Max',
            windows: [
              {
                id: '5h',
                label: '5-hour window',
                scope: { _tag: 'all' },
                usedPercent: 40,
                remainingPercent: 60,
              },
            ],
            fetchedAt: cachedAt,
          },
          stale: {
            reason: 'rateLimited',
            detail: '429',
            retryAfterMs: 120_000,
            failedAt: cachedAt + 10_000,
          },
        },
      ],
    };

    const handlers = QuotaRpcs.toLayer({
      'Quota.snapshot': () => Effect.succeed(snapshot),
      'Quota.forAgent': ({ agentId }) => Effect.succeed({ _tag: 'needsLogin' as const, agentId }),
    });

    TestBed.configureTestingModule({
      imports: [UsagePage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(UsagePage);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="quota-card-antigravity"]')?.textContent).toContain(
      '1.5.22+',
    );
    const staleText = el.querySelector('[data-testid="quota-stale-claude"]')?.textContent ?? '';
    expect(staleText).toContain('Rate limited');
    expect(staleText).toContain(expectedTime);
    expect(staleText).toContain('retry in 2m');
    expect(staleText).toContain('Retry');
  });

  it('shows Device switcher when Paired devices exist, routes Quota fetches & Refresh to the selected Remote device, and handles offline state', async () => {
    const connections: ReadonlyArray<DeviceConnection> = [
      { id: REMOTE_ONLINE, name: 'Studio Mac', status: { _tag: 'Online', name: 'Studio Mac' } },
      { id: REMOTE_OFFLINE, name: 'Linux Box', status: { _tag: 'Offline' } },
    ];
    const localSnapshot: QuotaSnapshot = {
      fetchedAt: Date.now(),
      agents: [
        {
          _tag: 'available',
          quota: {
            agentId: ANTIGRAVITY,
            subscriptionLabel: 'Local Plan',
            windows: [
              {
                id: '5h',
                label: '5-hour window',
                scope: { _tag: 'all' },
                usedPercent: 20,
                remainingPercent: 80,
              },
            ],
            fetchedAt: Date.now(),
          },
        },
      ],
    };
    const remoteSnapshot: QuotaSnapshot = {
      fetchedAt: Date.now(),
      agents: [
        {
          _tag: 'available',
          quota: {
            agentId: ANTIGRAVITY,
            subscriptionLabel: 'Studio Ultra',
            windows: [
              {
                id: '5h',
                label: '5-hour window',
                scope: { _tag: 'all' },
                usedPercent: 55,
                remainingPercent: 45,
              },
            ],
            fetchedAt: Date.now(),
          },
        },
      ],
    };

    const snapshotCalls: Array<{ device: string | undefined; force: boolean | undefined }> = [];
    const reconnectCalls: Array<DeviceId> = [];

    const handlers = Layer.mergeAll(
      makeDevicesHandlers(connections, (id) => reconnectCalls.push(id)),
      QuotaRpcs.toLayer({
        'Quota.snapshot': (payload, options) =>
          Effect.sync(() => {
            const device = options.headers[DEVICE_SCOPE_HEADER];
            snapshotCalls.push({ device, force: payload.force });
            return device === REMOTE_ONLINE ? remoteSnapshot : localSnapshot;
          }),
        'Quota.forAgent': ({ agentId }) =>
          Effect.succeed({ _tag: 'notInstalled' as const, agentId }),
      }),
    );

    TestBed.configureTestingModule({
      imports: [UsagePage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(UsagePage);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const switcher = el.querySelector('[data-testid="usage-device-switcher"]');
    expect(switcher).not.toBeNull();
    expect(el.querySelector('[data-testid="usage-device-local"]')?.textContent).toContain('Local');
    expect(
      el.querySelector(`[data-testid="usage-device-${REMOTE_ONLINE}"]`)?.textContent,
    ).toContain('Studio Mac');
    expect(
      el.querySelector(`[data-testid="usage-device-${REMOTE_OFFLINE}"]`)?.textContent,
    ).toContain('Linux Box');

    // Defaults to Local
    expect(el.textContent).toContain('Local Plan');
    expect(
      el.querySelector('[data-testid="quota-remaining-antigravity"]')?.textContent?.trim(),
    ).toBe('80% left');
    expect(snapshotCalls).toEqual([{ device: undefined, force: undefined }]);

    // Select connected Remote device
    el.querySelector<HTMLButtonElement>(`[data-testid="usage-device-${REMOTE_ONLINE}"]`)?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    expect(el.textContent).toContain('Studio Ultra');
    expect(
      el.querySelector('[data-testid="quota-remaining-antigravity"]')?.textContent?.trim(),
    ).toBe('45% left');
    expect(snapshotCalls).toEqual([
      { device: undefined, force: undefined },
      { device: REMOTE_ONLINE, force: undefined },
    ]);

    // Manual Refresh on Remote device sends force: true to that Remote device only
    el.querySelector<HTMLButtonElement>('[data-testid="usage-refresh"]')?.click();
    await flush();
    fixture.detectChanges();
    expect(snapshotCalls).toEqual([
      { device: undefined, force: undefined },
      { device: REMOTE_ONLINE, force: undefined },
      { device: REMOTE_ONLINE, force: true },
    ]);

    // Select offline Remote device -> renders non-destructive Offline card with Reconnect
    el.querySelector<HTMLButtonElement>(`[data-testid="usage-device-${REMOTE_OFFLINE}"]`)?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const offlineCard = el.querySelector('[data-testid="usage-remote-status"]');
    expect(offlineCard?.textContent).toContain('Linux Box');
    expect(offlineCard?.textContent).toContain('Offline');
    expect(el.querySelector('[data-testid="quota-grid"]')).toBeNull();

    el.querySelector<HTMLButtonElement>('[data-testid="usage-remote-reconnect"]')?.click();
    await flush();
    expect(reconnectCalls).toEqual([REMOTE_OFFLINE]);
  });

  it('renders an Update required card when an online Remote device does not expose Quota RPCs', async () => {
    const connections: ReadonlyArray<DeviceConnection> = [
      { id: REMOTE_ONLINE, name: 'Older Mac', status: { _tag: 'Online', name: 'Older Mac' } },
    ];

    const handlers = Layer.mergeAll(
      makeDevicesHandlers(connections),
      QuotaRpcs.toLayer({
        'Quota.snapshot': (_payload, options) => {
          const device = options.headers[DEVICE_SCOPE_HEADER];
          if (device === REMOTE_ONLINE) {
            return Effect.die('Quota.snapshot is not served to Paired devices');
          }
          return Effect.succeed({ fetchedAt: Date.now(), agents: [] });
        },
        'Quota.forAgent': ({ agentId }) =>
          Effect.succeed({ _tag: 'notInstalled' as const, agentId }),
      }),
    );

    TestBed.configureTestingModule({
      imports: [UsagePage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(UsagePage);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>(`[data-testid="usage-device-${REMOTE_ONLINE}"]`)?.click();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const unsupportedCard = el.querySelector('[data-testid="usage-remote-unsupported"]');
    expect(unsupportedCard).not.toBeNull();
    expect(unsupportedCard?.textContent).toContain('Update required');
    expect(unsupportedCard?.textContent).toContain('older version of Spence');
  });

  it('renders an explicit empty state when no Agents are returned', async () => {
    const handlers = QuotaRpcs.toLayer({
      'Quota.snapshot': () => Effect.succeed({ fetchedAt: Date.now(), agents: [] }),
      'Quota.forAgent': ({ agentId }) => Effect.succeed({ _tag: 'notInstalled' as const, agentId }),
    });

    TestBed.configureTestingModule({
      imports: [UsagePage],
      providers: [{ provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) }],
    });

    const fixture = TestBed.createComponent(UsagePage);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="usage-empty"]')?.textContent).toContain(
      'No Agents available',
    );
  });
});
