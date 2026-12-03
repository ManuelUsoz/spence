import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { DEVICE_SCOPE_HEADER, DeviceId } from '../../../shared/devices/devices.rpc';
import {
  QuotaRpcs,
  type AgentQuotaStatus,
  type QuotaSnapshot,
  type QuotaWindow,
} from '../../../shared/quota/quota.rpc';
import type { ContextUsage } from '../../../shared/sessions/sessions.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { UsageState } from '../../core/usage-state';
import { ContextRing } from './context-ring';

const claudeId = AgentId.make('claude');
const peerId = DeviceId.make('device-peer-1');

const makeWindow = (
  overrides: Partial<QuotaWindow> & { id: string; label: string },
): QuotaWindow => ({
  scope: { _tag: 'all' },
  usedPercent: 100 - (overrides.remainingPercent ?? 50),
  remainingPercent: 50,
  ...overrides,
});

const availableStatus = (
  agentId: AgentId,
  windows: ReadonlyArray<QuotaWindow>,
): AgentQuotaStatus => ({
  _tag: 'available',
  quota: {
    agentId,
    subscriptionLabel: 'Max',
    windows: [...windows],
    fetchedAt: Date.now(),
  },
});

const snapshotOf = (...agents: ReadonlyArray<AgentQuotaStatus>): QuotaSnapshot => ({
  agents: [...agents],
  fetchedAt: Date.now(),
});

@Component({
  imports: [ContextRing],
  template: `
    <app-context-ring
      [usage]="usage()"
      [agentName]="agentName()"
      [agentId]="agentId()"
      [modelId]="modelId()"
      [deviceId]="deviceId()"
    />
  `,
})
class ContextRingHost {
  readonly usage = signal<ContextUsage>({ _tag: 'reported', used: 24_000, capacity: 200_000 });
  readonly agentName = signal('Claude');
  readonly agentId = signal<AgentId | null>(claudeId);
  readonly modelId = signal<string | null | undefined>('claude-sonnet-4');
  readonly deviceId = signal<DeviceId | null>(null);
}

const byTestId = (fixture: ComponentFixture<ContextRingHost>, id: string): HTMLElement => {
  const el = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
    `[data-testid="${id}"]`,
  );
  if (el === null) throw new Error(`Missing [data-testid="${id}"]`);
  return el;
};

const queryTestId = (fixture: ComponentFixture<ContextRingHost>, id: string): HTMLElement | null =>
  (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-testid="${id}"]`);

const tooltipContainer = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-testid="context-ring-quota"]')?.parentElement ?? null;

const openTooltip = (fixture: ComponentFixture<ContextRingHost>): void => {
  const ring = byTestId(fixture, 'context-ring');
  ring.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
  fixture.detectChanges();
};

const mount = (
  quotaSnapshotHandler: (
    payload: { readonly force?: boolean },
    options: { readonly headers: Record<string, string> },
  ) => Effect.Effect<QuotaSnapshot>,
): ComponentFixture<ContextRingHost> => {
  TestBed.configureTestingModule({
    imports: [ContextRingHost],
    providers: [
      {
        provide: DESKTOP_LAYER,
        useValue: makeDesktopTestLayer(
          QuotaRpcs.toLayer({
            'Quota.snapshot': quotaSnapshotHandler,
            'Quota.forAgent': () => Effect.die('Quota.forAgent not used in this test'),
          }),
        ),
      },
    ],
  });
  const fixture = TestBed.createComponent(ContextRingHost);
  fixture.detectChanges();
  return fixture;
};

describe('ContextRing Quota integration', () => {
  it('renders relevant Quota windows tightest-first with reset countdowns beneath Context usage', async () => {
    const inTwoHours = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const inThreeDays = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

    const fixture = mount(() =>
      Effect.succeed(
        snapshotOf(
          availableStatus(claudeId, [
            makeWindow({
              id: 'weekly',
              label: '7-day',
              remainingPercent: 72,
              resetsAt: inThreeDays,
            }),
            makeWindow({
              id: 'rolling',
              label: '5-hour',
              remainingPercent: 34,
              resetsAt: inTwoHours,
            }),
          ]),
        ),
      ),
    );

    openTooltip(fixture);
    await vi.waitFor(() => {
      const rows = document.querySelectorAll('[data-testid="context-ring-quota-window"]');
      expect(rows.length).toBe(2);
    });

    const rows = Array.from(document.querySelectorAll('[data-testid="context-ring-quota-window"]'));
    expect(rows[0]?.textContent).toContain('5-hour');
    expect(rows[0]?.textContent).toContain('34% left');
    expect(rows[0]?.textContent).toContain('Resets in');
    expect(rows[1]?.textContent).toContain('7-day');
    expect(rows[1]?.textContent).toContain('72% left');
    expect(tooltipContainer()?.textContent).toContain('24.00k / 200.00k');
  });

  it('filters Model-scoped windows to the active Model alongside all-scope windows', async () => {
    const fixture = mount(() =>
      Effect.succeed(
        snapshotOf(
          availableStatus(claudeId, [
            makeWindow({
              id: 'all-5h',
              label: '5-hour',
              scope: { _tag: 'all' },
              remainingPercent: 60,
              resetLabel: 'Resets in 1h',
            }),
            makeWindow({
              id: 'sonnet-pool',
              label: 'Sonnet 4',
              scope: { _tag: 'model', modelId: 'claude-sonnet-4' },
              remainingPercent: 40,
              resetLabel: 'Resets in 2h',
            }),
            makeWindow({
              id: 'opus-pool',
              label: 'Opus 4',
              scope: { _tag: 'model', modelId: 'claude-opus-4' },
              remainingPercent: 10,
              resetLabel: 'Resets in 3h',
            }),
          ]),
        ),
      ),
    );

    openTooltip(fixture);
    await vi.waitFor(() => {
      const rows = document.querySelectorAll('[data-testid="context-ring-quota-window"]');
      expect(rows.length).toBe(2);
    });

    const texts = Array.from(
      document.querySelectorAll('[data-testid="context-ring-quota-window"]'),
    ).map((el) => el.textContent ?? '');
    expect(texts[0]).toContain('Sonnet 4');
    expect(texts[1]).toContain('5-hour');
    expect(texts.join(' ')).not.toContain('Opus 4');
    // Opus 4 is at 10% but excluded by active Model, so no low-quota dot should appear.
    expect(queryTestId(fixture, 'context-ring-quota-cue')).toBeNull();
  });

  it('displays selected Agent Quota on a draft Session before Turn 1 when Context usage is unavailable', async () => {
    const fixture = mount(() =>
      Effect.succeed(
        snapshotOf(
          availableStatus(claudeId, [
            makeWindow({
              id: 'rolling',
              label: '5-hour',
              remainingPercent: 80,
              resetLabel: 'Resets in 4h',
            }),
          ]),
        ),
      ),
    );
    fixture.componentInstance.usage.set({ _tag: 'unavailable' });
    fixture.detectChanges();

    openTooltip(fixture);
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="context-ring-quota"]')).not.toBeNull();
    });

    const tip = tooltipContainer();
    expect(tip?.textContent).toContain('Context usage unavailable');
    expect(tip?.textContent).toContain('5-hour');
    expect(tip?.textContent).toContain('80% left');
  });

  it('queries the owning Paired device for Remote Sessions and degrades cleanly when offline', async () => {
    const seenHeaders: Array<string | undefined> = [];
    const fixture = mount((_payload, options) => {
      seenHeaders.push(options.headers[DEVICE_SCOPE_HEADER]);
      if (options.headers[DEVICE_SCOPE_HEADER] === peerId) {
        return Effect.die('DeviceUnavailable: peer offline');
      }
      return Effect.succeed(snapshotOf());
    });

    fixture.componentInstance.deviceId.set(peerId);
    fixture.detectChanges();

    await vi.waitFor(() => expect(seenHeaders).toContain(peerId));

    // Context usage arc still renders cleanly despite offline Remote Device.
    expect(byTestId(fixture, 'context-ring-arc')).not.toBeNull();
    expect(queryTestId(fixture, 'context-ring-quota-cue')).toBeNull();
  });

  it('shows attention dot at <= 15% remaining and destructive cue at 0%', async () => {
    const lowFixture = mount(() =>
      Effect.succeed(
        snapshotOf(
          availableStatus(claudeId, [
            makeWindow({ id: 'rolling', label: '5-hour', remainingPercent: 15 }),
          ]),
        ),
      ),
    );

    await vi.waitFor(() => {
      const cue = queryTestId(lowFixture, 'context-ring-quota-cue');
      expect(cue).not.toBeNull();
      expect(cue?.classList.contains('bg-attention')).toBe(true);
      expect(cue?.classList.contains('bg-destructive')).toBe(false);
    });

    TestBed.resetTestingModule();

    const emptyFixture = mount(() =>
      Effect.succeed(
        snapshotOf(
          availableStatus(claudeId, [
            makeWindow({ id: 'rolling', label: '5-hour', remainingPercent: 0 }),
          ]),
        ),
      ),
    );

    await vi.waitFor(() => {
      const cue = queryTestId(emptyFixture, 'context-ring-quota-cue');
      expect(cue).not.toBeNull();
      expect(cue?.classList.contains('bg-destructive')).toBe(true);
      expect(cue?.classList.contains('bg-attention')).toBe(false);
    });
  });

  it('opens the Usage page pre-selected to the active Session owning Device on click', async () => {
    const fixture = mount(() => Effect.succeed(snapshotOf()));
    const usageState = TestBed.inject(UsageState);

    byTestId(fixture, 'context-ring').click();
    expect(usageState.open()).toBe(true);
    expect(usageState.selectedDeviceId()).toBeNull();

    usageState.close();
    fixture.componentInstance.deviceId.set(peerId);
    fixture.detectChanges();

    byTestId(fixture, 'context-ring').click();
    expect(usageState.open()).toBe(true);
    expect(usageState.selectedDeviceId()).toBe(peerId);
  });
});
