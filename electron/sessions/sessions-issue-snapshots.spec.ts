import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { IssueTrackerError } from '../../src/shared/issue-trackers/issue-tracker-error';
import { IssueKey } from '../../src/shared/issue-trackers/issue-key';
import { IssueSnapshots } from '../issue-trackers/issue-snapshots';
import { Sessions } from './sessions';
import {
  agentAnswering,
  liveState,
  TIMEOUT,
  events,
  text,
  transcript,
  untilTurnEnd,
  withSessionsCustom,
} from './sessions-spec-fakes';

describe('Sessions Issue snapshots', () => {
  it.effect('stores a refreshed Issue snapshot on the user Message', () =>
    withSessionsCustom(
      {
        issueSnapshots: Layer.succeed(IssueSnapshots, {
          snapshot: (ref) =>
            Effect.succeed({
              _tag: 'issue',
              ref,
              title: 'Current title',
              type: 'Issue',
              state: 'open',
              url: 'https://example.com/123',
              binding: {
                kind: 'github-issues',
                canonicalPath: 'owner/repo',
                scope: { opaque: 'all', label: 'All' },
              },
              isClosed: false,
              author: '',
              assignees: [],
              labels: [],
              milestone: null,
              createdAt: '',
              updatedAt: '',
              comments: [],
              omittedComments: 0,
              body: 'Current Issue body',
            }),
        }),
      },
      (projectId) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const id = yield* sessions.create(projectId);
          yield* sessions.prompt(id, text('echo:hello'), undefined, undefined, [
            { projectId, key: IssueKey.make('123') },
          ]);
          const items = transcript(yield* untilTurnEnd(events(id)));
          const message = items.find((item) => item._tag === 'Message' && item.role === 'user');
          expect(message?._tag === 'Message' && message.parts).toContainEqual(
            expect.objectContaining({
              _tag: 'issue',
              title: 'Current title',
              binding: {
                kind: 'github-issues',
                canonicalPath: 'owner/repo',
                scope: { opaque: 'all', label: 'All' },
              },
              isClosed: false,
              author: '',
              assignees: [],
              labels: [],
              milestone: null,
              createdAt: '',
              updatedAt: '',
              comments: [],
              omittedComments: 0,
              body: 'Current Issue body',
            }),
          );
        }),
    ),
  );
  it.effect('leaves an unsent Session as a draft when snapshot retrieval fails', () =>
    withSessionsCustom(
      {
        issueSnapshots: Layer.succeed(IssueSnapshots, {
          snapshot: () =>
            Effect.fail(new IssueTrackerError({ reason: 'NotFound', detail: 'Issue missing' })),
        }),
      },
      (projectId) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const id = yield* sessions.create(projectId);
          const error = yield* Effect.flip(
            sessions.prompt(id, text('keep this'), undefined, undefined, [
              { projectId, key: IssueKey.make('123') },
            ]),
          );
          expect(error.reason).toBe('IssueUnavailable');
          expect(error.detail).toBe('Issue missing');
          expect(yield* sessions.isDraft(id)).toBe(true);
        }),
    ),
  );
  it.live(
    'snapshots Issues at enqueue and steer time',
    () => {
      let title = 'First version';
      return withSessionsCustom(
        {
          issueSnapshots: Layer.succeed(IssueSnapshots, {
            snapshot: (ref) =>
              Effect.sync(() => ({
                _tag: 'issue',
                ref,
                title,
                type: 'Issue',
                state: 'open',
                url: 'https://example.com/123',
                binding: {
                  kind: 'github-issues',
                  canonicalPath: 'owner/repo',
                  scope: { opaque: 'all', label: 'All' },
                },
                isClosed: false,
                author: '',
                assignees: [],
                labels: [],
                milestone: null,
                createdAt: '',
                updatedAt: '',
                comments: [],
                omittedComments: 0,
                body: title,
              })),
          }),
        },
        (projectId) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const id = yield* sessions.create(projectId);
            yield* liveState(
              id,
              (state) => state.agentStatus === 'ready' && state.steeringSupported === true,
            );
            yield* sessions.prompt(id, text('steer-hold'));
            yield* liveState(id, (state) => state.runningTurn !== undefined);
            yield* agentAnswering(id);
            const refs = [{ projectId, key: IssueKey.make('123') }];
            yield* sessions.enqueue(id, text('queued'), undefined, refs);
            title = 'Second version';
            yield* sessions.steer(id, text('redirect'), undefined, refs);
            const state = yield* liveState(id, (value) => value.queue.length === 1);
            expect(state.queue[0]?.parts).toContainEqual(
              expect.objectContaining({ _tag: 'issue', body: 'First version' }),
            );
            yield* sessions.cancel(id);
            const items = transcript(yield* untilTurnEnd(events(id)));
            expect(items).toContainEqual(
              expect.objectContaining({
                _tag: 'Message',
                steer: true,
                parts: expect.arrayContaining([
                  expect.objectContaining({ _tag: 'issue', body: 'Second version' }),
                ]),
              }),
            );
          }),
      );
    },
    TIMEOUT,
  );
});
