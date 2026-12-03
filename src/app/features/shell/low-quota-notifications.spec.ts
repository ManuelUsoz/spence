import { TestBed } from '@angular/core/testing';
import { toast } from '@ui/toast';
import { Effect } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentId } from '../../../shared/agents/agents.rpc';
import { DeviceId } from '../../../shared/devices/devices.rpc';
import { QuotaRpcs, type QuotaSnapshot, type QuotaWindow } from '../../../shared/quota/quota.rpc';
import { makeDesktopTestLayer } from '../../core/desktop-layers';
import { DESKTOP_LAYER } from '../../core/effect-runtime';
import { QuotaState } from '../../core/quota-state';
import { UsageState } from '../../core/usage-state';
import { LowQuotaNotifications } from './low-quota-notifications';
import { SettingsState } from './settings-state';

const CLAUDE = AgentId.make('claude');
const CODEX = AgentId.make('codex');
const REMOTE_DEVICE = DeviceId.make('dev-remote');

const makeWindow = (overrides: Partial<QuotaWindow> = {}): QuotaWindow => ({
  id: '5h',
  label: '5-hour window',
  scope: { _tag: 'all' },
  usedPercent: 88,
  remainingPercent: 12,
  resetsAt: '2026-12-03T05:00:00.000Z',
  ...overrides,
});

const makeSnapshot = (windows: ReadonlyArray<QuotaWindow>, agentId = CLAUDE): QuotaSnapshot => ({
  fetchedAt: Date.now(),
  agents: [
    {
      _tag: 'available',
      quota: {
        agentId,
        windows,
        fetchedAt: Date.now(),
      },
    },
  ],
});

const setup = (getSnapshot: () => QuotaSnapshot) => {
  const handlers = QuotaRpcs.toLayer({
    'Quota.snapshot': () => Effect.sync(getSnapshot),
    'Quota.forAgent': () => Effect.die('unused'),
  });

  TestBed.configureTestingModule({
    providers: [
      { provide: DESKTOP_LAYER, useValue: makeDesktopTestLayer(handlers) },
      LowQuotaNotifications,
    ],
  });

  const notifications = TestBed.inject(LowQuotaNotifications);
  const quotaState = TestBed.inject(QuotaState);
  const usageState = TestBed.inject(UsageState);
  const settings = TestBed.inject(SettingsState);
  return { notifications, quotaState, usageState, settings };
};

describe('LowQuotaNotifications', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('fires a warning toast once when remaining crosses <= 15% and deduplicates within the same cycle', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockReturnValue('toast-1');
    let current = makeSnapshot([makeWindow({ usedPercent: 50, remainingPercent: 50 })]);
    const { quotaState } = setup(() => current);

    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).not.toHaveBeenCalled();

    current = makeSnapshot([makeWindow({ usedPercent: 88, remainingPercent: 12 })]);
    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [title, options] = warnSpy.mock.calls[0] ?? [];
    expect(String(title)).toContain('Claude');
    expect(String(title)).toContain('5-hour window');
    expect(String(title)).toContain('12%');
    expect(options?.action?.label).toBe('View usage');

    // Subsequent refresh in the same cycle does not re-fire
    current = makeSnapshot([makeWindow({ usedPercent: 92, remainingPercent: 8 })]);
    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('fires one additional alert when remaining reaches 0% and does not repeat', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockReturnValue('toast-1');
    let current = makeSnapshot([makeWindow({ usedPercent: 88, remainingPercent: 12 })]);
    const { quotaState } = setup(() => current);

    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).toHaveBeenCalledTimes(1);

    current = makeSnapshot([makeWindow({ usedPercent: 100, remainingPercent: 0 })]);
    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(String(warnSpy.mock.calls[1]?.[0])).toContain('exhausted');

    // Subsequent 0% refresh does not repeat
    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it('re-arms notifications when resetsAt rolls over to a new cycle', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockReturnValue('toast-1');
    let current = makeSnapshot([
      makeWindow({ remainingPercent: 10, resetsAt: '2026-12-03T05:00:00.000Z' }),
    ]);
    const { quotaState } = setup(() => current);

    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // New resetsAt cycle re-arms the low threshold
    current = makeSnapshot([
      makeWindow({ remainingPercent: 10, resetsAt: '2026-12-03T10:00:00.000Z' }),
    ]);
    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it('suppresses toasts when already viewing the Usage page for that Device, but not for another Device', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockReturnValue('toast-1');
    const current = makeSnapshot([makeWindow({ remainingPercent: 10 })], CODEX);
    const { quotaState, usageState } = setup(() => current);

    // Viewing Local Usage suppresses Local toasts
    usageState.openUsage(null);
    await quotaState.load(null);
    TestBed.flushEffects();
    expect(warnSpy).not.toHaveBeenCalled();

    // Remote Device toast is still shown while viewing Local Usage
    await quotaState.load(REMOTE_DEVICE);
    TestBed.flushEffects();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('opens the Usage page for the target Device and closes Settings when clicking "View usage"', async () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockReturnValue('toast-1');
    const current = makeSnapshot([makeWindow({ remainingPercent: 5 })]);
    const { quotaState, usageState, settings } = setup(() => current);

    settings.set(true);
    await quotaState.load(REMOTE_DEVICE);
    TestBed.flushEffects();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const options = warnSpy.mock.calls[0]?.[1];
    const action = options?.action;
    expect(action).toBeDefined();
    if (action !== undefined && 'onClick' in action) {
      action.onClick({} as MouseEvent);
    }

    expect(settings.open()).toBe(false);
    expect(usageState.open()).toBe(true);
    expect(usageState.selectedDeviceId()).toBe(REMOTE_DEVICE);
  });
});
