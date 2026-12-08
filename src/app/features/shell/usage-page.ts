import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  LOCALE_ID,
  signal,
} from '@angular/core';
import { Effect, Exit } from 'effect';
import { AgentTile } from '@ui/agent-tile';
import { HlmBadgeImports } from '@ui/badge';
import { HlmButtonImports } from '@ui/button';
import { HlmCardImports } from '@ui/card';
import { HlmProgressImports } from '@ui/progress';
import { HlmSeparatorImports } from '@ui/separator';
import { HlmToggleGroupImports } from '@ui/toggle-group';
import type { AgentId } from '../../../shared/agents/agents.rpc';
import { DeviceId, type DeviceConnection } from '../../../shared/devices/devices.rpc';
import {
  agentIdOfQuotaStatus,
  type AgentQuotaStatus,
  type QuotaExtraUsage,
  type QuotaStaleInfo,
  type QuotaWindow,
} from '../../../shared/quota/quota.rpc';
import type { ProjectId } from '../../../shared/projects/projects.rpc';
import type { ProjectUsageSummary } from '../../../shared/sessions/sessions.rpc';
import { DesktopApi } from '../../core/desktop-api';
import { onDevice } from '../../core/device-scope';
import { EffectRuntime } from '../../core/effect-runtime';
import {
  formatAgentName,
  formatCompactDuration,
  formatResetCountdown,
} from '../../core/quota-format';
import { QuotaState } from '../../core/quota-state';
import { RemoteDevices } from '../../core/remote-devices';
import {
  formatCompactTokenCount,
  formatUsageCosts,
  formatUsageDuration,
} from '../../core/usage-format';
import { UsageState } from '../../core/usage-state';

const LOCAL_DEVICE_VALUE = '__local__';

const formatExtraUsage = (extra: QuotaExtraUsage): string => {
  const currency = extra.currency ?? 'USD';
  const fmt = (amount: number) =>
    currency === 'USD' ? `$${amount.toFixed(2)}` : `${amount.toFixed(2)} ${currency}`;
  if (extra.usedAmount !== undefined && extra.limitAmount !== undefined) {
    return `${fmt(extra.usedAmount)} / ${fmt(extra.limitAmount)}`;
  }
  if (extra.usedAmount !== undefined) {
    return `${fmt(extra.usedAmount)} used`;
  }
  return extra.enabled ? 'Enabled' : 'Disabled';
};

/** Top-level Usage page showing Subscription Quota across all Catalog Agents. */
@Component({
  selector: 'app-usage-page',
  imports: [
    AgentTile,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmProgressImports,
    HlmSeparatorImports,
    HlmToggleGroupImports,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex h-full min-h-0 flex-1 flex-col overflow-y-auto',
  },
  template: `
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6" data-testid="usage-page">
      <header class="flex flex-wrap items-start justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h1 class="font-display text-foreground text-2xl font-normal" i18n>Usage</h1>
          <p class="text-muted-foreground text-sm" i18n>Subscription quota across your Agents.</p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          @if (pairedDevices().length > 0) {
            <hlm-toggle-group
              type="single"
              variant="outline"
              size="sm"
              [nullable]="false"
              [value]="selectedToggleValue()"
              (valueChange)="onDeviceToggle($event)"
              data-testid="usage-device-switcher"
              aria-label="Device"
              i18n-aria-label
            >
              <button
                hlmToggleGroupItem
                type="button"
                [value]="localDeviceValue"
                data-testid="usage-device-local"
                class="gap-1.5"
              >
                <span class="bg-online size-2 shrink-0 rounded-full" aria-hidden="true"></span>
                <span i18n>Local</span>
              </button>
              @for (device of pairedDevices(); track device.id) {
                <button
                  hlmToggleGroupItem
                  type="button"
                  [value]="device.id"
                  [attr.data-testid]="'usage-device-' + device.id"
                  class="gap-1.5"
                >
                  <span
                    class="size-2 shrink-0 rounded-full"
                    [class]="device.status._tag === 'Online' ? 'bg-online' : 'bg-muted-foreground'"
                    aria-hidden="true"
                  ></span>
                  <span class="max-w-36 truncate">{{ deviceDisplayName(device) }}</span>
                </button>
              }
            </hlm-toggle-group>
          }

          <button
            hlmBtn
            type="button"
            variant="outline"
            size="sm"
            data-testid="usage-refresh"
            [disabled]="loading() || !canFetchQuota()"
            (click)="refresh()"
            i18n
          >
            {{ loading() ? 'Refreshing…' : 'Refresh' }}
          </button>
        </div>
      </header>

      <section class="flex flex-col gap-4" aria-labelledby="usage-quota-heading">
        <div class="flex items-center justify-between">
          <h2 id="usage-quota-heading" class="text-foreground text-sm font-medium" i18n>Quota</h2>
        </div>

        @if (deviceId() !== null && !canFetchQuota()) {
          <section hlmCard data-testid="usage-remote-status">
            <div hlmCardHeader class="flex flex-row items-center justify-between gap-2 pb-2">
              <h3 hlmCardTitle class="truncate text-sm font-medium">{{ selectedRemoteName() }}</h3>
              <span hlmBadge variant="secondary">{{ remoteStatusBadge() }}</span>
            </div>
            <div hlmCardContent class="flex flex-wrap items-center justify-between gap-3 text-sm">
              <span class="text-muted-foreground">{{ remoteStatusMessage() }}</span>
              @if (canReconnectRemote()) {
                <button
                  hlmBtn
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="usage-remote-reconnect"
                  (click)="reconnectRemote()"
                  i18n
                >
                  Reconnect
                </button>
              }
            </div>
          </section>
        } @else {
          @if (error(); as err) {
            @if (err.kind === 'unsupported') {
              <section hlmCard data-testid="usage-remote-unsupported">
                <div hlmCardHeader class="flex flex-row items-center justify-between gap-2 pb-2">
                  <h3 hlmCardTitle class="text-sm font-medium" i18n>
                    Quota unavailable on this Device
                  </h3>
                  <span hlmBadge variant="secondary" i18n>Update required</span>
                </div>
                <div
                  hlmCardContent
                  class="flex flex-wrap items-center justify-between gap-3 text-sm"
                >
                  <span class="text-muted-foreground" i18n>
                    This Device is running an older version of Spence that does not support
                    Subscription quota yet. Update Spence on this Device to view its quota.
                  </span>
                  <button hlmBtn type="button" variant="outline" size="sm" (click)="refresh()" i18n>
                    Retry
                  </button>
                </div>
              </section>
            } @else {
              <section hlmCard data-testid="usage-error">
                <div hlmCardHeader class="flex flex-row items-center justify-between gap-2 pb-2">
                  <h3 hlmCardTitle class="text-sm font-medium">
                    {{ err.kind === 'unreachable' ? 'Device unreachable' : 'Could not load quota' }}
                  </h3>
                  <span hlmBadge variant="destructive" i18n>Unavailable</span>
                </div>
                <div
                  hlmCardContent
                  class="flex flex-wrap items-center justify-between gap-3 text-sm"
                >
                  <span class="text-muted-foreground">{{ err.detail }}</span>
                  <button hlmBtn type="button" variant="outline" size="sm" (click)="refresh()" i18n>
                    Retry
                  </button>
                </div>
              </section>
            }
          }

          @if (orderedAgents().length === 0 && loading()) {
            <p class="text-muted-foreground text-sm" data-testid="usage-loading" i18n>
              Loading quota…
            </p>
          } @else if (orderedAgents().length > 0) {
            <div
              class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
              data-testid="quota-grid"
            >
              @for (status of orderedAgents(); track agentIdOf(status)) {
                @let id = agentIdOf(status);
                @let name = agentName(id);

                @switch (status._tag) {
                  @case ('available') {
                    @let primary = status.quota.windows[0];
                    @let secondary = status.quota.windows.slice(1);
                    <section
                      hlmCard
                      [attr.data-testid]="'quota-card-' + id"
                      data-quota-state="available"
                      class="flex flex-col justify-between"
                    >
                      <div
                        hlmCardHeader
                        class="flex flex-row items-center justify-between gap-2 pb-2"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <app-agent-tile [agentId]="id" [name]="name" size="md" />
                          <h3 hlmCardTitle class="truncate text-sm font-medium">{{ name }}</h3>
                        </div>
                        @if (status.quota.subscriptionLabel; as subscriptionLabel) {
                          <span hlmBadge variant="secondary" class="shrink-0">{{
                            subscriptionLabel
                          }}</span>
                        }
                      </div>

                      <div hlmCardContent class="flex flex-1 flex-col gap-3">
                        @if (primary !== undefined) {
                          <div class="flex flex-col gap-1.5">
                            <div class="flex items-baseline justify-between gap-2">
                              <span
                                class="text-2xl font-semibold tabular-nums"
                                [class]="remainingClass(primary.remainingPercent)"
                                [attr.data-testid]="'quota-remaining-' + id"
                              >
                                {{ primary.remainingPercent }}% left
                              </span>
                              <span
                                class="text-muted-foreground text-xs tabular-nums"
                                [attr.data-testid]="'quota-used-' + id"
                              >
                                {{ primary.usedPercent }}% used
                              </span>
                            </div>

                            <hlm-progress [value]="primary.usedPercent" class="h-1.5">
                              <hlm-progress-indicator
                                [class]="barClass(primary.remainingPercent)"
                              />
                            </hlm-progress>

                            <div class="flex items-center justify-between gap-2 text-xs">
                              <span class="text-muted-foreground truncate">{{
                                primary.label
                              }}</span>
                              @if (resetText(primary); as reset) {
                                <span class="text-muted-foreground shrink-0 tabular-nums">
                                  {{ reset }}
                                </span>
                              }
                            </div>
                          </div>
                        } @else {
                          <p class="text-muted-foreground text-sm" i18n>No active quota windows.</p>
                        }

                        @if (secondary.length > 0) {
                          <hlm-separator />
                          <div class="flex flex-col gap-2.5">
                            @for (win of secondary; track win.id) {
                              <div class="flex flex-col gap-1">
                                <div class="flex items-baseline justify-between gap-2 text-xs">
                                  <span class="text-foreground truncate font-medium">
                                    {{ win.label }}
                                  </span>
                                  <span
                                    class="shrink-0 tabular-nums"
                                    [class]="remainingClass(win.remainingPercent)"
                                  >
                                    {{ win.remainingPercent }}% left
                                  </span>
                                </div>
                                <hlm-progress [value]="win.usedPercent" class="h-1">
                                  <hlm-progress-indicator
                                    [class]="barClass(win.remainingPercent)"
                                  />
                                </hlm-progress>
                                @if (resetText(win); as reset) {
                                  <span class="text-muted-foreground text-[11px] tabular-nums">
                                    {{ reset }}
                                  </span>
                                }
                              </div>
                            }
                          </div>
                        }

                        @if (status.quota.extraUsage; as extra) {
                          @if (extra.enabled) {
                            <hlm-separator />
                            <div class="flex items-center justify-between gap-2 text-xs">
                              <span class="text-muted-foreground">
                                {{ extra.label ?? 'Extra usage' }}
                              </span>
                              <span class="text-foreground tabular-nums">
                                {{ extraUsageText(extra) }}
                              </span>
                            </div>
                          }
                        }

                        @if (status.stale; as stale) {
                          <hlm-separator />
                          <div
                            class="flex items-center justify-between gap-2 text-xs"
                            [attr.data-testid]="'quota-stale-' + id"
                          >
                            <span class="text-attention">
                              {{ staleMessage(status.quota.fetchedAt, stale) }}
                            </span>
                            <button
                              hlmBtn
                              type="button"
                              variant="ghost"
                              size="sm"
                              (click)="retryAgent(id)"
                              i18n
                            >
                              Retry
                            </button>
                          </div>
                        }
                      </div>
                    </section>
                  }

                  @case ('updateRequired') {
                    <section
                      hlmCard
                      [attr.data-testid]="'quota-card-' + id"
                      data-quota-state="updateRequired"
                    >
                      <div
                        hlmCardHeader
                        class="flex flex-row items-center justify-between gap-2 pb-2"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <app-agent-tile [agentId]="id" [name]="name" size="md" />
                          <h3 hlmCardTitle class="truncate text-sm font-medium">{{ name }}</h3>
                        </div>
                        <span hlmBadge variant="secondary" i18n>Update required</span>
                      </div>
                      <div hlmCardContent class="text-muted-foreground text-sm">
                        Update {{ name }} to {{ status.minimumVersion }}+ to view Subscription
                        quota.
                      </div>
                    </section>
                  }

                  @case ('needsLogin') {
                    <section
                      hlmCard
                      [attr.data-testid]="'quota-card-' + id"
                      data-quota-state="needsLogin"
                    >
                      <div
                        hlmCardHeader
                        class="flex flex-row items-center justify-between gap-2 pb-2"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <app-agent-tile [agentId]="id" [name]="name" size="md" />
                          <h3 hlmCardTitle class="truncate text-sm font-medium">{{ name }}</h3>
                        </div>
                        <span hlmBadge variant="secondary" i18n>Needs login</span>
                      </div>
                      <div hlmCardContent class="text-muted-foreground text-sm">
                        {{ status.detail ?? 'Sign in to view Subscription quota.' }}
                      </div>
                    </section>
                  }

                  @case ('noSubscriptionQuota') {
                    <section
                      hlmCard
                      [attr.data-testid]="'quota-card-' + id"
                      data-quota-state="noSubscriptionQuota"
                    >
                      <div
                        hlmCardHeader
                        class="flex flex-row items-center justify-between gap-2 pb-2"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <app-agent-tile [agentId]="id" [name]="name" size="md" />
                          <h3 hlmCardTitle class="truncate text-sm font-medium">{{ name }}</h3>
                        </div>
                        <span hlmBadge variant="outline" i18n>No subscription quota</span>
                      </div>
                      <div hlmCardContent class="text-muted-foreground text-sm">
                        {{ status.detail ?? 'API key — no subscription quota.' }}
                      </div>
                    </section>
                  }

                  @case ('error') {
                    <section
                      hlmCard
                      [attr.data-testid]="'quota-card-' + id"
                      data-quota-state="error"
                    >
                      <div
                        hlmCardHeader
                        class="flex flex-row items-center justify-between gap-2 pb-2"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <app-agent-tile [agentId]="id" [name]="name" size="md" />
                          <h3 hlmCardTitle class="truncate text-sm font-medium">{{ name }}</h3>
                        </div>
                        <span hlmBadge variant="destructive" i18n>Error</span>
                      </div>
                      <div hlmCardContent class="flex items-center justify-between gap-3 text-sm">
                        <span class="text-muted-foreground">{{ status.detail }}</span>
                        <button
                          hlmBtn
                          type="button"
                          variant="outline"
                          size="sm"
                          (click)="retryAgent(id)"
                          i18n
                        >
                          Retry
                        </button>
                      </div>
                    </section>
                  }

                  @case ('notInstalled') {
                    <section
                      hlmCard
                      [attr.data-testid]="'quota-card-' + id"
                      data-quota-state="notInstalled"
                      class="opacity-70"
                    >
                      <div
                        hlmCardHeader
                        class="flex flex-row items-center justify-between gap-2 py-4"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <app-agent-tile [agentId]="id" [name]="name" size="md" />
                          <h3
                            hlmCardTitle
                            class="text-muted-foreground truncate text-sm font-medium"
                          >
                            {{ name }}
                          </h3>
                        </div>
                        <span class="text-muted-foreground text-xs" i18n>Not installed</span>
                      </div>
                    </section>
                  }
                }
              }
            </div>
          } @else if (error() === null) {
            <section hlmCard data-testid="usage-empty">
              <div hlmCardHeader class="pb-2">
                <h3 hlmCardTitle class="text-sm font-medium" i18n>No Agents available</h3>
              </div>
              <div hlmCardContent class="text-muted-foreground text-sm" i18n>
                No Subscription quota sources were found for this Device.
              </div>
            </section>
          }
        }
      </section>

      @if (canFetchQuota()) {
        <section
          class="flex flex-col gap-4"
          aria-labelledby="usage-projects-heading"
          data-testid="usage-projects-section"
        >
          <div class="flex items-center justify-between">
            <h2 id="usage-projects-heading" class="text-foreground text-sm font-medium" i18n>
              Project usage
            </h2>
          </div>

          @if (projectUsageRows().length > 0) {
            <section hlmCard>
              <div hlmCardContent class="divide-border divide-y p-0">
                @for (row of projectUsageRows(); track row.projectId) {
                  <div
                    class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                    data-testid="usage-project-row"
                  >
                    <div class="min-w-0">
                      <p class="text-foreground truncate font-medium">{{ row.name }}</p>
                      <p class="text-muted-foreground text-xs tabular-nums">
                        {{ row.sessionsLabel }}
                      </p>
                    </div>
                    <div class="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                      <span class="text-muted-foreground">{{ row.turnsLabel }}</span>
                      @if (row.durationLabel !== null) {
                        <span class="text-muted-foreground">{{ row.durationLabel }}</span>
                      }
                      @if (row.tokensLabel !== null) {
                        <span class="text-foreground font-medium">{{ row.tokensLabel }}</span>
                      }
                      @if (row.costLabel !== null) {
                        <span class="text-foreground font-medium">{{ row.costLabel }}</span>
                      }
                    </div>
                  </div>
                }
              </div>
            </section>
          } @else if (!projectUsageLoading()) {
            <section hlmCard data-testid="usage-projects-empty">
              <div hlmCardContent class="text-muted-foreground py-4 text-sm" i18n>
                No Session usage recorded yet.
              </div>
            </section>
          }
        </section>
      }
    </div>
  `,
})
export class UsagePage {
  protected readonly usageState = inject(UsageState);
  protected readonly quotaState = inject(QuotaState);
  protected readonly remoteDevices = inject(RemoteDevices);
  private readonly runtime = inject(EffectRuntime);
  private readonly locale = inject(LOCALE_ID);
  protected readonly projectUsageLoading = signal(false);
  private readonly projectSummaries = signal<ReadonlyArray<ProjectUsageSummary>>([]);
  private readonly projectNames = signal<ReadonlyMap<ProjectId, string>>(new Map());

  protected readonly projectUsageRows = computed(() => {
    const names = this.projectNames();
    return this.projectSummaries()
      .filter((summary) => summary.total.turns > 0)
      .sort((a, b) => b.total.totalTokens - a.total.totalTokens || b.total.turns - a.total.turns)
      .map((summary) => {
        const sessionsPart =
          summary.sessionCount === 1
            ? $localize`1 session`
            : $localize`${summary.sessionCount} sessions`;
        const workersPart =
          summary.workerCount > 0
            ? summary.workerCount === 1
              ? $localize` · 1 worker`
              : $localize` · ${summary.workerCount} workers`
            : '';
        const turnsLabel =
          summary.total.turns === 1 ? $localize`1 turn` : $localize`${summary.total.turns} turns`;
        return {
          projectId: summary.projectId,
          name: names.get(summary.projectId) ?? summary.projectId,
          sessionsLabel: `${sessionsPart}${workersPart}`,
          turnsLabel,
          durationLabel:
            summary.total.durationMs > 0 ? formatUsageDuration(summary.total.durationMs) : null,
          tokensLabel:
            summary.total.totalTokens > 0
              ? `${formatCompactTokenCount(summary.total.totalTokens, this.locale)} tok`
              : null,
          costLabel: formatUsageCosts(summary.total.costs, this.locale),
        };
      });
  });
  private readonly timeFmt = new Intl.DateTimeFormat(this.locale, {
    hour: 'numeric',
    minute: '2-digit',
  });

  protected readonly localDeviceValue = LOCAL_DEVICE_VALUE;
  protected readonly pairedDevices = this.remoteDevices.connections;
  protected readonly deviceId = computed(() => this.usageState.selectedDeviceId());
  protected readonly selectedToggleValue = computed(() => this.deviceId() ?? LOCAL_DEVICE_VALUE);
  protected readonly selectedRemote = computed<DeviceConnection | null>(() => {
    const id = this.deviceId();
    if (id === null) return null;
    return this.pairedDevices().find((d) => d.id === id) ?? null;
  });
  protected readonly canFetchQuota = computed<boolean>(() => {
    if (this.deviceId() === null) return true;
    return this.selectedRemote()?.status._tag === 'Online';
  });
  protected readonly selectedRemoteName = computed<string>(() => {
    const remote = this.selectedRemote();
    if (remote === null) return 'Remote device';
    return this.deviceDisplayName(remote);
  });
  protected readonly remoteStatusBadge = computed<string>(() => {
    const status = this.selectedRemote()?.status._tag;
    switch (status) {
      case 'Offline':
        return 'Offline';
      case 'Connecting':
        return 'Connecting…';
      case 'Reconnecting':
        return 'Reconnecting…';
      case 'NeedsUpdate':
        return 'Update required';
      case 'UnpairedByOther':
        return 'Unpaired';
      case 'IdentityChanged':
        return 'Identity changed';
      case 'Online':
      case undefined:
        return 'Unavailable';
    }
  });
  protected readonly remoteStatusMessage = computed<string>(() => {
    const remote = this.selectedRemote();
    const name = this.selectedRemoteName();
    if (remote === null) {
      return 'This Paired device is not available.';
    }
    switch (remote.status._tag) {
      case 'Offline':
        return `${name} is offline. Connect it to view its Subscription quota.`;
      case 'Connecting':
        return `Connecting to ${name}…`;
      case 'Reconnecting':
        return `Reconnecting to ${name}…`;
      case 'NeedsUpdate':
        return remote.status.update === 'Local'
          ? `Update Spence on this Device to view Subscription quota from ${name}.`
          : `Update Spence on ${name} to view its Subscription quota.`;
      case 'UnpairedByOther':
        return `${name} unpaired this Device. Pair again in Settings > Devices to view its quota.`;
      case 'IdentityChanged':
        return `${name} presented a different certificate. Verify it in Settings > Devices.`;
      case 'Online':
        return '';
    }
  });
  protected readonly canReconnectRemote = computed<boolean>(
    () => this.selectedRemote()?.status._tag === 'Offline',
  );

  protected readonly snapshot = computed(() => this.quotaState.snapshotFor(this.deviceId()));
  protected readonly loading = computed(() => this.quotaState.loadingFor(this.deviceId()));
  protected readonly error = computed(() => this.quotaState.errorFor(this.deviceId()));

  /** Installed/active Agents first, not-installed muted cards at the end. */
  protected readonly orderedAgents = computed<ReadonlyArray<AgentQuotaStatus>>(() => {
    const snap = this.snapshot();
    if (snap === null) return [];
    const active: Array<AgentQuotaStatus> = [];
    const notInstalled: Array<AgentQuotaStatus> = [];
    for (const status of snap.agents) {
      if (status._tag === 'notInstalled') {
        notInstalled.push(status);
      } else {
        active.push(status);
      }
    }
    return [...active, ...notInstalled];
  });

  constructor() {
    effect(() => {
      const device = this.deviceId();
      if (!this.canFetchQuota()) return;
      void this.quotaState.load(device);
      void this.loadProjectUsage(device);
    });
  }

  private async loadProjectUsage(device: DeviceId | null): Promise<void> {
    this.projectUsageLoading.set(true);
    const scopeDevice = device ?? undefined;
    const exit = await this.runtime.run(
      Effect.all([
        DesktopApi.use((api) => api['Session.projectUsageSummary']({})).pipe(
          onDevice(scopeDevice),
          Effect.orElseSucceed(() => [] as ReadonlyArray<ProjectUsageSummary>),
        ),
        DesktopApi.use((api) => api['Projects.list']()).pipe(
          onDevice(scopeDevice),
          Effect.orElseSucceed(() => []),
        ),
      ]),
    );
    if (this.deviceId() !== device) return;
    this.projectUsageLoading.set(false);
    if (Exit.isSuccess(exit)) {
      const [summaries, projects] = exit.value;
      this.projectSummaries.set(summaries);
      this.projectNames.set(new Map(projects.map((p) => [p.id, p.name])));
    }
  }

  protected onDeviceToggle(value: unknown): void {
    if (typeof value !== 'string' || value === '') return;
    if (value === LOCAL_DEVICE_VALUE) {
      this.usageState.selectedDeviceId.set(null);
      return;
    }
    this.usageState.selectedDeviceId.set(DeviceId.make(value));
  }

  protected deviceDisplayName(device: DeviceConnection): string {
    return device.status._tag === 'Online' ? device.status.name : device.name;
  }

  protected reconnectRemote(): void {
    const id = this.deviceId();
    if (id === null) return;
    void this.remoteDevices.retry(id);
  }

  protected refresh(): void {
    if (!this.canFetchQuota()) return;
    const device = this.deviceId();
    void this.quotaState.load(device, { force: true });
    void this.loadProjectUsage(device);
  }

  protected retryAgent(agentId: AgentId): void {
    void this.quotaState.refreshAgent(agentId, this.deviceId());
  }

  protected agentIdOf(status: AgentQuotaStatus): AgentId {
    return agentIdOfQuotaStatus(status);
  }

  protected agentName(agentId: AgentId): string {
    return formatAgentName(agentId);
  }

  protected resetText(window: QuotaWindow): string | null {
    return formatResetCountdown(window, Date.now());
  }

  protected staleMessage(fetchedAt: number, stale: QuotaStaleInfo): string {
    const time = this.timeFmt.format(new Date(fetchedAt));
    const retryPart =
      stale.retryAfterMs !== undefined && stale.retryAfterMs > 0
        ? $localize`:@@usage.staleRetryIn: · retry in ${formatCompactDuration(stale.retryAfterMs)}:duration:`
        : '';
    return stale.reason === 'rateLimited'
      ? $localize`:@@usage.staleRateLimited:Rate limited — cached from ${time}:time:${retryPart}:retryPart:`
      : $localize`:@@usage.staleFailed:Refresh failed — cached from ${time}:time:${retryPart}:retryPart:`;
  }

  protected extraUsageText(extra: QuotaExtraUsage): string {
    return formatExtraUsage(extra);
  }

  protected remainingClass(remainingPercent: number): string {
    if (remainingPercent <= 0) return 'text-destructive';
    if (remainingPercent <= 15) return 'text-attention';
    return 'text-foreground';
  }

  protected barClass(remainingPercent: number): string {
    if (remainingPercent <= 0) return 'bg-destructive';
    if (remainingPercent <= 15) return 'bg-attention';
    return 'bg-primary';
  }
}
