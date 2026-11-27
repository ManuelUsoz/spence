import { describe, expect, it } from '@effect/vitest';
import { Context, Effect, Layer } from 'effect';
import { RpcClient, RpcServer } from 'effect/rpc';
import { MessageChannel } from 'node:worker_threads';
import { IssueTrackersRpcs } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { layerClientProtocol } from '../../src/shared/rpc/message-port-protocol';
import { clientPort, serverPort } from './ipc-fakes';
import { layerIpcServer, RpcPortHandoff } from './ipc-server';

describe('IssueTrackersRpcs', () => {
  it.live('round trips account operations over binary MessagePort RPC', () =>
    Effect.gen(function* () {
      let received = '';
      const handlers = IssueTrackersRpcs.toLayer({
        'IssueTrackers.getAccount': () =>
          Effect.succeed({ status: 'connected' as const, secretStorageAvailable: true }),
        'IssueTrackers.connectAzure': ({ token }) =>
          Effect.sync(() => {
            received = token;
          }),
        'IssueTrackers.verifyAzure': () => Effect.void,
        'IssueTrackers.disconnectAzure': () => Effect.void,
      });
      const context = yield* Layer.build(
        RpcServer.layer(IssueTrackersRpcs).pipe(
          Layer.provideMerge(layerIpcServer),
          Layer.provide(handlers),
        ),
      );
      const { port1, port2 } = new MessageChannel();
      Context.get(context, RpcPortHandoff).bind(serverPort(port1));
      const protocol = yield* Layer.build(layerClientProtocol(clientPort(port2)));
      const client = yield* RpcClient.make(IssueTrackersRpcs).pipe(Effect.provideContext(protocol));
      yield* client['IssueTrackers.connectAzure']({ token: 'pat', persistMode: 'secure' });
      expect(received).toBe('pat');
      expect(yield* client['IssueTrackers.getAccount']()).toEqual({
        status: 'connected',
        secretStorageAvailable: true,
      });
      yield* client['IssueTrackers.verifyAzure']();
      yield* client['IssueTrackers.disconnectAzure']();
    }).pipe(Effect.scoped),
  );
});
