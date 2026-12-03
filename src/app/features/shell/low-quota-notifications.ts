import { effect, inject, Injectable, untracked } from '@angular/core';
import { toast } from '@ui/toast';
import type { AgentId } from '../../../shared/agents/agents.rpc';
import type { DeviceId } from '../../../shared/devices/devices.rpc';
import type { QuotaWindow } from '../../../shared/quota/quota.rpc';
import { QuotaState } from '../../core/quota-state';
import { UsageState } from '../../core/usage-state';
import { SettingsState } from './settings-state';

const LOW_QUOTA_THRESHOLD_PERCENT = 15;
const EXHAUSTED_THRESHOLD_PERCENT = 0;

type QuotaThreshold = 'low' | 'exhausted';

const AGENT_NAMES: Readonly<Record<string, string>> = {
  antigravity: 'Antigravity',
  claude: 'Claude',
  codex: 'Codex',
};

const formatAgentName = (agentId: AgentId): string =>
  AGENT_NAMES[agentId] ?? agentId.charAt(0).toUpperCase() + agentId.slice(1);

const formatResetText = (window: QuotaWindow, nowMs: number): string | null => {
  if (window.resetsAt !== undefined) {
    const targetMs = Date.parse(window.resetsAt);
    if (!Number.isNaN(targetMs)) {
      const diffMs = targetMs - nowMs;
      if (diffMs <= 0) return $localize`Resets soon`;
      const totalMinutes = Math.ceil(diffMs / 60_000);
      const days = Math.floor(totalMinutes / (24 * 60));
      const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
      const minutes = totalMinutes % 60;
      if (days > 0) return $localize`Resets in ${days}d ${hours}h`;
      if (hours > 0) return $localize`Resets in ${hours}h ${minutes}m`;
      return $localize`Resets in ${minutes}m`;
    }
  }
  return window.resetLabel ?? null;
};

const cycleKeyOf = (
  deviceId: DeviceId | null,
  agentId: AgentId,
  window: QuotaWindow,
  threshold: QuotaThreshold,
): string =>
  `${deviceId ?? '__local__'}::${agentId}::${window.id}::${window.resetsAt ?? ''}::${threshold}`;

/**
 * Observes incoming Quota readings from `QuotaState` while the Shell is mounted and shows
 * non-spammy in-app warning toasts when a window crosses `<= 15%` remaining or `0%` (exhausted).
 * Alerts are strictly in-app toasts (never OS notifications or Session Attention badges).
 */
@Injectable()
export class LowQuotaNotifications {
  private readonly quotaState = inject(QuotaState);
  private readonly usageState = inject(UsageState);
  private readonly settings = inject(SettingsState);
  private readonly fired = new Set<string>();

  constructor() {
    effect(() => {
      const entries = this.quotaState.entries();
      const nowMs = Date.now();
      for (const { deviceId, snapshot } of entries) {
        const viewingDeviceUsage = untracked(
          () => this.usageState.open() && this.usageState.selectedDeviceId() === deviceId,
        );
        if (viewingDeviceUsage) continue;

        for (const status of snapshot.agents) {
          if (status._tag !== 'available') continue;
          const { agentId, windows } = status.quota;
          for (const window of windows) {
            this.evaluateWindow(deviceId, agentId, window, nowMs);
          }
        }
      }
    });
  }

  private evaluateWindow(
    deviceId: DeviceId | null,
    agentId: AgentId,
    window: QuotaWindow,
    nowMs: number,
  ): void {
    const remaining = window.remainingPercent;
    if (remaining <= EXHAUSTED_THRESHOLD_PERCENT) {
      const exhaustedKey = cycleKeyOf(deviceId, agentId, window, 'exhausted');
      if (this.fired.has(exhaustedKey)) return;
      this.fired.add(cycleKeyOf(deviceId, agentId, window, 'low'));
      this.fired.add(exhaustedKey);
      this.showToast(deviceId, agentId, window, 'exhausted', nowMs);
      return;
    }

    if (remaining <= LOW_QUOTA_THRESHOLD_PERCENT) {
      const lowKey = cycleKeyOf(deviceId, agentId, window, 'low');
      if (this.fired.has(lowKey)) return;
      this.fired.add(lowKey);
      this.showToast(deviceId, agentId, window, 'low', nowMs);
    }
  }

  private showToast(
    deviceId: DeviceId | null,
    agentId: AgentId,
    window: QuotaWindow,
    threshold: QuotaThreshold,
    nowMs: number,
  ): void {
    const agentName = formatAgentName(agentId);
    const remainingRounded = Math.max(0, Math.round(window.remainingPercent));
    const title =
      threshold === 'exhausted'
        ? $localize`${agentName} ${window.label} quota exhausted`
        : $localize`${agentName} ${window.label} quota low (${remainingRounded}% left)`;
    const resetText = formatResetText(window, nowMs);
    const description =
      resetText ??
      (threshold === 'exhausted'
        ? $localize`0% remaining`
        : $localize`${remainingRounded}% remaining`);

    toast.warning(title, {
      description,
      testId: 'low-quota-toast',
      action: {
        label: $localize`View usage`,
        onClick: () => this.openUsage(deviceId),
      },
    });
  }

  private openUsage(deviceId: DeviceId | null): void {
    this.settings.set(false);
    this.usageState.openUsage(deviceId);
  }
}
