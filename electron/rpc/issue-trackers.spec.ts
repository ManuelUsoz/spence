import { describe, expect, it } from '@effect/vitest';
import { Context, Effect, Layer, Stream } from 'effect';
import { RpcClient, RpcServer } from 'effect/rpc';
import { MessageChannel } from 'node:worker_threads';
import { IssueTrackersRpcs } from '../../src/shared/issue-trackers/issue-trackers.rpc';
import { IssueKey } from '../../src/shared/issue-trackers/issue-key';
import { ProjectId } from '../../src/shared/projects/projects.rpc';
import { layerClientProtocol } from '../../src/shared/rpc/message-port-protocol';
import { clientPort, serverPort } from './ipc-fakes';
import { layerIpcServer, RpcPortHandoff } from './ipc-server';

describe('IssueTrackersRpcs', () => {
  it.live('round trips account operations over binary MessagePort RPC', () =>
    Effect.gen(function* () {
      let received = '';
      const issue = {
        key: IssueKey.make('12'),
        title: 'Fix',
        type: 'Bug',
        state: 'Resolved',
        isClosed: false,
        assignedToMe: true,
        labels: ['urgent'],
        assignees: ['Alice'],
        author: 'Bob',
        updatedAt: '2026-01-01',
        commentCount: 1,
        url: 'https://example.com/12',
      };
      const handlers = IssueTrackersRpcs.toLayer({
        'IssueTrackers.listIssues': () => Effect.succeed([issue]),
        'IssueTrackers.lookupByKey': () =>
          Effect.succeed({ ...issue, body: 'Lookup', comments: [], linked: [] }),
        'IssueTrackers.getIssue': () =>
          Effect.succeed({ ...issue, body: 'Body', comments: [], linked: [] }),
        'IssueTrackers.changes': () =>
          Stream.make({ projectId: ProjectId.make('p'), status: 'scope-missing' as const }),
        'IssueTrackers.getAccount': () =>
          Effect.succeed({ status: 'connected' as const, secretStorageAvailable: true }),
        'IssueTrackers.connectAzure': ({ token }) =>
          Effect.sync(() => {
            received = token;
          }),
        'IssueTrackers.verifyAzure': () => Effect.void,
        'IssueTrackers.disconnectAzure': () => Effect.void,
        'IssueTrackers.discoverScopes': () =>
          Effect.succeed([{ opaque: 'all', label: 'Entire project' }]),
        'IssueTrackers.suggestBinding': () => Effect.succeed(null),
        'IssueTrackers.discoverProjects': () => Effect.succeed([]),
        'IssueTrackers.getBindingImpact': () => Effect.succeed({ drafts: 2, attachments: 3 }),
        'IssueTrackers.setBinding': () => Effect.void,
        'IssueTrackers.clearBinding': () => Effect.void,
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
      expect(yield* client['IssueTrackers.listIssues']({ projectId: ProjectId.make('p') })).toEqual(
        [issue],
      );
      expect(
        yield* client['IssueTrackers.getIssue']({ projectId: ProjectId.make('p'), key: issue.key }),
      ).toMatchObject({ ...issue, body: 'Body', linked: [] });
      expect(
        yield* client['IssueTrackers.lookupByKey']({
          projectId: ProjectId.make('p'),
          key: issue.key,
        }),
      ).toMatchObject({ body: 'Lookup' });
      yield* client['IssueTrackers.connectAzure']({ token: 'pat', persistMode: 'secure' });
      expect(received).toBe('pat');
      expect(yield* client['IssueTrackers.getAccount']()).toEqual({
        status: 'connected',
        secretStorageAvailable: true,
      });
      yield* client['IssueTrackers.verifyAzure']();
      yield* client['IssueTrackers.disconnectAzure']();
      expect(
        yield* client['IssueTrackers.discoverScopes']({
          kind: 'github-issues',
          path: 'owner/repo',
        }),
      ).toEqual([{ opaque: 'all', label: 'Entire project' }]);
      expect(
        yield* client['IssueTrackers.getBindingImpact']({ projectId: ProjectId.make('p') }),
      ).toEqual({ drafts: 2, attachments: 3 });
      expect(
        yield* Stream.runCollect(
          client['IssueTrackers.changes']({ projectId: ProjectId.make('p') }),
        ),
      ).toEqual([{ projectId: ProjectId.make('p'), status: 'scope-missing' }]);
    }).pipe(Effect.scoped),
  );
});
