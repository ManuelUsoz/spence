import { computed, inject, Injectable, signal } from '@angular/core';
import { Cause, Effect, Predicate } from 'effect';
import type { AgentId } from '../../shared/agents/agents.rpc';
import { DeviceId } from '../../shared/devices/devices.rpc';
import {
  agentIdOfQuotaStatus,
  type AgentQuotaStatus,
  type QuotaSnapshot,
} from '../../shared/quota/quota.rpc';
import { DesktopApi } from './desktop-api';
import { onDevice } from './device-scope';
import { EffectRuntime } from './effect-runtime';

const LOCAL_KEY = '__local__';
const keyOf = (deviceId: DeviceId | null): string => deviceId ?? LOCAL_KEY;
const deviceIdOfKey = (key: string): DeviceId | null =>
  key === LOCAL_KEY ? null : DeviceId.make(key);

/** A cached Quota snapshot paired with its owning Device (`null` for Local). */
export interface QuotaDeviceSnapshot {
  readonly deviceId: DeviceId | null;
  readonly snapshot: QuotaSnapshot;
}

/** Classified failure when fetching a Device's Quota snapshot. */
export interface QuotaLoadError {
  readonly kind: 'unsupported' | 'unreachable' | 'error';
  readonly detail: string;
}

const UNSUPPORTED_PATTERN =
  /not served|handler not found|unknown rpc|not implemented|nosuchelement|method not found/i;
const UNREACHABLE_PATTERN =
  /deviceunavailable|rpcclienterror|offline|not connected|unreachable|econnrefused|connection closed/i;

const classifyQuotaError = (err: unknown): QuotaLoadError => {
  const detail = err instanceof Error ? err.message : String(err);
  if (
    Predicate.isTagged(err, 'DeviceUnavailable') ||
    Predicate.isTagged(err, 'RpcClientError') ||
    UNREACHABLE_PATTERN.test(detail)
  ) {
    return { kind: 'unreachable', detail };
  }
  if (UNSUPPORTED_PATTERN.test(detail)) {
    return { kind: 'unsupported', detail };
  }
  return { kind: 'error', detail };
};

/** Renderer-side cache and loader for Subscription Quota across Local and Paired devices. */
@Injectable({ providedIn: 'root' })
export class QuotaState {
  private readonly runtime = inject(EffectRuntime);

  private readonly snapshots = signal<ReadonlyMap<string, QuotaSnapshot>>(new Map());
  private readonly loadingKeys = signal<ReadonlySet<string>>(new Set());
  private readonly errors = signal<ReadonlyMap<string, QuotaLoadError>>(new Map());

  /** All cached Quota snapshots across Local and Paired devices. */
  readonly entries = computed<ReadonlyArray<QuotaDeviceSnapshot>>(() =>
    Array.from(this.snapshots().entries(), ([key, snapshot]) => ({
      deviceId: deviceIdOfKey(key),
      snapshot,
    })),
  );

  snapshotFor(deviceId: DeviceId | null = null): QuotaSnapshot | null {
    return this.snapshots().get(keyOf(deviceId)) ?? null;
  }

  loadingFor(deviceId: DeviceId | null = null): boolean {
    return this.loadingKeys().has(keyOf(deviceId));
  }

  errorFor(deviceId: DeviceId | null = null): QuotaLoadError | null {
    return this.errors().get(keyOf(deviceId)) ?? null;
  }

  agentStatusFor(agentId: AgentId, deviceId: DeviceId | null = null): AgentQuotaStatus | undefined {
    const snap = this.snapshotFor(deviceId);
    if (snap === null) return undefined;
    return snap.agents.find((a) => agentIdOfQuotaStatus(a) === agentId);
  }

  load(deviceId: DeviceId | null = null, options?: { readonly force?: boolean }): Promise<void> {
    const key = keyOf(deviceId);
    this.setLoading(key, true);
    this.clearError(key);

    const payload = options?.force === true ? { force: true } : {};
    const effect = DesktopApi.use((api) => api['Quota.snapshot'](payload)).pipe(
      onDevice(deviceId ?? undefined),
      Effect.tap((snapshot) =>
        Effect.sync(() => {
          this.snapshots.update((map) => {
            const next = new Map(map);
            next.set(key, snapshot);
            return next;
          });
        }),
      ),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.sync(() => {
              this.errors.update((map) => {
                const next = new Map(map);
                next.set(key, classifyQuotaError(Cause.squash(cause)));
                return next;
              });
            }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          this.setLoading(key, false);
        }),
      ),
      Effect.asVoid,
    );

    return this.runtime.run(effect).then(() => undefined);
  }

  refreshAgent(agentId: AgentId, deviceId: DeviceId | null = null): Promise<void> {
    const key = keyOf(deviceId);
    const effect = DesktopApi.use((api) => api['Quota.forAgent']({ agentId, force: true })).pipe(
      onDevice(deviceId ?? undefined),
      Effect.tap((updated) =>
        Effect.sync(() => {
          this.snapshots.update((map) => {
            const existing = map.get(key);
            const now = Date.now();
            const next = new Map(map);
            if (existing === undefined) {
              next.set(key, { agents: [updated], fetchedAt: now });
            } else {
              const replaced = existing.agents.some((a) => agentIdOfQuotaStatus(a) === agentId)
                ? existing.agents.map((a) => (agentIdOfQuotaStatus(a) === agentId ? updated : a))
                : [...existing.agents, updated];
              next.set(key, { agents: replaced, fetchedAt: now });
            }
            return next;
          });
        }),
      ),
      Effect.catch(() => Effect.void),
      Effect.asVoid,
    );

    return this.runtime.run(effect).then(() => undefined);
  }

  private setLoading(key: string, loading: boolean): void {
    this.loadingKeys.update((set) => {
      const next = new Set(set);
      if (loading) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  private clearError(key: string): void {
    this.errors.update((map) => {
      if (!map.has(key)) return map;
      const next = new Map(map);
      next.delete(key);
      return next;
    });
  }
}
