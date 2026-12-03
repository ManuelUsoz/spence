/**
 * Quota over Remote: the viewer fetches Subscription Quota from a Paired host via `DEVICE_SCOPE_HEADER`,
 * independently of the viewer's own Local QuotaService.
 */
import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { RpcClient } from 'effect/rpc';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import { DEVICE_SCOPE_HEADER, type DeviceId } from '../../src/shared/devices/devices.rpc';
import type { AgentQuota, AgentQuotaStatus } from '../../src/shared/quota/quota.rpc';
import { makeTestDevice, pairDevices } from '../devices/test-peer';
import { QuotaAdapters, type QuotaAdapter, type QuotaAdapterResult } from '../quota/port';
import { layerQuotaService } from '../quota/quota-service';
import { layerQuotaHandlersWith } from '../rpc/quota';

const TIMEOUT = 60_000;
const ANTIGRAVITY = AgentId.make('antigravity');
const CLAUDE = AgentId.make('claude');

const onDevice =
  (device: DeviceId) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    RpcClient.withHeaders(effect, { [DEVICE_SCOPE_HEADER]: device });

const makeStaticAdapter = (agentId: AgentId, result: QuotaAdapterResult): QuotaAdapter => ({
  agentId,
  fetch: Effect.succeed(result),
});

describe('Quota over Remote', () => {
  it.live(
    'routes Quota.snapshot and Quota.forAgent to the targeted Paired device independently of Local',
    () =>
      Effect.gen(function* () {
        const hostQuota: AgentQuota = {
          agentId: ANTIGRAVITY,
          subscriptionLabel: 'Host Ultra',
          windows: [
            {
              id: '5h',
              label: '5-hour window',
              scope: { _tag: 'all' },
              usedPercent: 25,
              remainingPercent: 75,
            },
          ],
          fetchedAt: 1_700_000_000_000,
        };
        const localQuota: AgentQuota = {
          agentId: ANTIGRAVITY,
          subscriptionLabel: 'Local Pro',
          windows: [
            {
              id: '5h',
              label: '5-hour window',
              scope: { _tag: 'all' },
              usedPercent: 60,
              remainingPercent: 40,
            },
          ],
          fetchedAt: 1_700_000_000_000,
        };
        const hostStatus: AgentQuotaStatus = { _tag: 'available', quota: hostQuota };
        const localStatus: AgentQuotaStatus = { _tag: 'available', quota: localQuota };
        const hostClaude: AgentQuotaStatus = {
          _tag: 'needsLogin',
          agentId: CLAUDE,
          detail: 'Sign in on host.',
        };

        const host = yield* makeTestDevice({
          serve: layerQuotaHandlersWith.pipe(
            Layer.provide(layerQuotaService),
            Layer.provide(
              Layer.succeed(QuotaAdapters, [
                makeStaticAdapter(ANTIGRAVITY, { _tag: 'ok', quota: hostQuota }),
                makeStaticAdapter(CLAUDE, { _tag: 'needsLogin', detail: 'Sign in on host.' }),
              ]),
            ),
          ),
        });
        const viewer = yield* makeTestDevice({
          serve: layerQuotaHandlersWith.pipe(
            Layer.provide(layerQuotaService),
            Layer.provide(
              Layer.succeed(QuotaAdapters, [
                makeStaticAdapter(ANTIGRAVITY, { _tag: 'ok', quota: localQuota }),
              ]),
            ),
          ),
        });
        yield* pairDevices(host, viewer);
        const hostId = (yield* host.identity).id;
        yield* viewer.awaitConnection(hostId, 'Online');
        const remote = onDevice(hostId);

        const localSnap = yield* viewer.desktop['Quota.snapshot']({});
        expect(localSnap.agents).toEqual([localStatus]);

        const remoteSnap = yield* remote(viewer.desktop['Quota.snapshot']({ force: true }));
        expect(remoteSnap.agents).toEqual([hostStatus, hostClaude]);

        const remoteClaude = yield* remote(
          viewer.desktop['Quota.forAgent']({ agentId: CLAUDE, force: true }),
        );
        expect(remoteClaude).toEqual(hostClaude);
      }).pipe(Effect.scoped),
    TIMEOUT,
  );
});
