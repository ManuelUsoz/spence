import { describe, expect, it } from '@effect/vitest';
import { Context, Effect, Layer, Scope } from 'effect';
import { TestClock } from 'effect/testing';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AgentId } from '../../src/shared/agents/agents.rpc';
import {
  type HandoffAttempt,
  HandoffAttemptId,
  MessageId,
  PermissionRequestId,
  SessionId,
  StepId,
  TurnId,
  type TranscriptItem,
} from '../../src/shared/sessions/sessions.rpc';
import { CustomGroupId, ProjectId, Timestamp } from '../../src/shared/projects/projects.rpc';
import { AcpSessionId } from '../acp/acpSession';
import { layerStore, Store } from '../store/store';
import {
  AgentContextId,
  BATCH_INTERVAL,
  layerSessionStore,
  SessionStore,
  type SessionMeta,
} from './session-store';

/** A fresh store root per test, removed afterwards. */
const withRoot = <A, E>(body: (root: string) => Effect.Effect<A, E>) =>
  Effect.acquireRelease(
    Effect.promise(() => mkdtemp(path.join(tmpdir(), 'spence-sessions-'))),
    (root) => Effect.promise(() => rm(root, { recursive: true, force: true })),
  ).pipe(Effect.flatMap(body), Effect.scoped);

/** A SessionStore over `root`, as one run of Spence sees it. A second call is a restart. */
const run = <A, E>(root: string, body: Effect.Effect<A, E, SessionStore>) =>
  body.pipe(Effect.provide(layerSessionStore.pipe(Layer.provide(layerStore(root)))), Effect.scoped);

const entries = (dir: string) =>
  Effect.promise(() => readdir(dir).catch((): ReadonlyArray<string> => []));

/** The seqs written to a Session's transcript file, read straight from disk. */
const onDisk = (root: string, id: string) =>
  Effect.promise(() =>
    readFile(path.join(root, 'sessions', id, 'transcript.jsonl'), 'utf8').catch(() => ''),
  ).pipe(
    Effect.map((text) =>
      text
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => (JSON.parse(line) as { seq: number }).seq),
    ),
  );

const projectId = ProjectId.make('project-1');
const turnId = TurnId.make('turn-1');

const meta = (id: string, overrides: Partial<SessionMeta> = {}): SessionMeta => {
  const activeContextId = AgentContextId.make('ctx-1');
  const agentId = overrides.agentId ?? AgentId.make('claude');
  return {
    id: SessionId.make(id),
    projectId,
    cwd: '/work/project',
    agentId,
    autoTitleIsPlaceholder: false,
    createdAt: 1000,
    lastActivityAt: 1000,
    activeContextId,
    contexts: [
      {
        id: activeContextId,
        agentId,
        acpSessionIds: [AcpSessionId.make('acp-1')],
        createdAt: 1000,
      },
    ],
    permissionMode: 'auto',
    ...overrides,
  };
};

const say = (text: string): TranscriptItem => ({
  _tag: 'Message',
  id: MessageId.make(`message-${text}`),
  turnId,
  role: 'user',
  parts: [{ _tag: 'text', text }],
});

describe('SessionStore', () => {
  it.effect('never writes a draft Session that has no events', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        yield* run(
          root,
          SessionStore.use((store) => store.createDraft(meta('draft'))),
        );
        expect(yield* entries(path.join(root, 'sessions'))).toEqual([]);
      }),
    ),
  );

  it.effect(
    'numbers appended events by seq and replays those after afterSeq, across restarts',
    () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const id = SessionId.make('s1');
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('s1'));
              const events = yield* store.append(id, [say('a'), say('b')]);
              expect(events.map((event) => event.seq)).toEqual([1, 2]);
              yield* store.flush(id);
            }),
          );
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              const events = yield* store.append(id, [say('c')]);
              expect(events.map((event) => event.seq)).toEqual([3]);
              const all = yield* store.replay(id);
              expect(all.map((event) => [event.seq, event.item])).toEqual([
                [1, say('a')],
                [2, say('b')],
                [3, say('c')],
              ]);
              const after = yield* store.replay(id, 2);
              expect(after.map((event) => event.seq)).toEqual([3]);
            }),
          );
        }),
      ),
  );

  it.effect('keeps image, audio and blob bytes once in blobs/ and inlines them on replay', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const id = SessionId.make('s1');
        const png = Buffer.from('not really a png').toString('base64');
        const wav = Buffer.from('not really a wav').toString('base64');
        const message: TranscriptItem = {
          _tag: 'Message',
          id: MessageId.make('m1'),
          turnId,
          role: 'user',
          parts: [
            { _tag: 'image', mimeType: 'image/png', data: png },
            { _tag: 'image', mimeType: 'image/png', data: png },
            { _tag: 'audio', mimeType: 'audio/wav', data: wav },
            {
              _tag: 'resource',
              uri: 'file:///x.bin',
              contents: { _tag: 'blob', blob: png },
            },
            { _tag: 'text', text: 'two pictures' },
          ],
        };
        yield* run(
          root,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            yield* store.createDraft(meta('s1'));
            yield* store.append(id, [message]);
          }),
        );

        const blobs = yield* entries(path.join(root, 'sessions', 's1', 'blobs'));
        expect(blobs).toHaveLength(2);
        const transcript = yield* Effect.promise(() =>
          readFile(path.join(root, 'sessions', 's1', 'transcript.jsonl'), 'utf8'),
        );
        expect(transcript).not.toContain(png);
        expect(transcript).not.toContain(wav);

        const replayed = yield* run(
          root,
          SessionStore.use((store) => store.replay(id)),
        );
        expect(replayed.map((event) => event.item)).toEqual([message]);
      }),
    ),
  );

  it.effect('writes a batch every 250 ms without being asked', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const id = SessionId.make('s1');
        const scope = yield* Scope.make();
        const context = yield* Layer.buildWithScope(
          layerSessionStore.pipe(Layer.provide(layerStore(root))),
          scope,
        );
        const store = Context.get(context, SessionStore);
        yield* store.createDraft(meta('s1'));
        yield* store.append(id, [say('a')]);
        expect(yield* onDisk(root, id)).toEqual([]);

        yield* TestClock.adjust(BATCH_INTERVAL);
        // The batch runs under the store's lock; any call on the store waits for it.
        yield* store.replay(id);
        expect(yield* onDisk(root, id)).toEqual([1]);
        // A crash: the scope is never closed, so nothing else is flushed.
      }),
    ),
  );

  it.effect('loses at most the unwritten tail in a crash', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const id = SessionId.make('s1');
        const scope = yield* Scope.make();
        const context = yield* Layer.buildWithScope(
          layerSessionStore.pipe(Layer.provide(layerStore(root))),
          scope,
        );
        const store = Context.get(context, SessionStore);
        yield* store.createDraft(meta('s1'));
        yield* store.append(id, [say('a'), say('b')]);
        yield* store.flush(id);
        yield* store.append(id, [say('c')]);
        // Crash: the scope is never closed.

        expect(yield* onDisk(root, id)).toEqual([1, 2]);
        const seqs = yield* run(
          root,
          Effect.gen(function* () {
            const restarted = yield* SessionStore;
            return (yield* restarted.append(id, [say('d')])).map((event) => event.seq);
          }),
        );
        expect(seqs).toEqual([3]);
      }),
    ),
  );

  it.effect("lists a Project's kept Sessions, most recent activity first", () =>
    withRoot((root) =>
      Effect.gen(function* () {
        yield* run(
          root,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            yield* store.createDraft(
              meta('old', {
                cwd: '/work/project-wt',
                userTitle: 'Old one',
                autoTitle: 'Auto',
                archivedAt: 5,
              }),
            );
            yield* store.createDraft(meta('new'));
            yield* store.createDraft(meta('other', { projectId: ProjectId.make('project-2') }));
            yield* store.createDraft(meta('draft'));
            yield* TestClock.setTime(10);
            yield* store.append(SessionId.make('old'), [say('a')]);
            yield* store.append(SessionId.make('other'), [say('a')]);
            yield* TestClock.setTime(20);
            yield* store.append(SessionId.make('new'), [say('a')]);
            // Listed before and after they are written.
            const unwritten = yield* store.list(projectId);
            yield* store.flush(SessionId.make('new'));
            expect(yield* store.list(projectId)).toEqual(unwritten);
          }),
        );

        const listed = yield* run(
          root,
          SessionStore.use((store) => store.list(projectId)),
        );
        expect(listed).toEqual([
          {
            id: 'new',
            agentId: 'claude',
            cwd: '/work/project',
            title: { autoIsPlaceholder: false },
            lastActivityAt: 20,
            status: 'idle',
          },
          {
            id: 'old',
            agentId: 'claude',
            cwd: '/work/project-wt',
            title: { user: 'Old one', auto: 'Auto', autoIsPlaceholder: false },
            lastActivityAt: 10,
            archivedAt: 5,
            status: 'idle',
          },
        ]);
      }),
    ),
  );

  it.effect('fails NotFound for a Session it does not know', () =>
    withRoot((root) =>
      run(
        root,
        Effect.gen(function* () {
          const store = yield* SessionStore;
          const error = yield* Effect.flip(store.replay(SessionId.make('nope')));
          expect(error.reason).toBe('NotFound');
          const appendError = yield* Effect.flip(store.append(SessionId.make('nope'), []));
          expect(appendError.reason).toBe('NotFound');
        }),
      ),
    ),
  );

  describe('relocate', () => {
    const sessionFile = (root: string, id: string) =>
      path.join(root, 'sessions', id, 'session.json');
    const readMeta = (root: string, id: string) =>
      Effect.promise(() => readFile(sessionFile(root, id), 'utf8')).pipe(
        Effect.map((text) => JSON.parse(text) as Record<string, unknown>),
      );
    const fromOld = (cwd: string) => cwd === '/work/project';

    it.effect('points the Sessions in the old folder at the new one, and only those', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('s1'));
              yield* store.createDraft(meta('s2', { cwd: '/elsewhere' }));
              yield* store.append(SessionId.make('s1'), [say('one')]);
              yield* store.append(SessionId.make('s2'), [say('two')]);
            }),
          );
          yield* run(
            root,
            SessionStore.use((store) => store.relocate(fromOld, '/moved/project')),
          );
          expect(yield* readMeta(root, 's1')).toMatchObject({
            version: 2,
            id: 's1',
            cwd: '/moved/project',
            agentId: 'claude',
          });
          expect((yield* readMeta(root, 's2'))['cwd']).toBe('/elsewhere');
        }),
      ),
    );

    it.effect('keeps the new folder when a Session it has in memory is appended to again', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              const id = SessionId.make('s1');
              yield* store.createDraft(meta('s1'));
              yield* store.append(id, [say('one')]);
              yield* store.flush(id);
              yield* store.relocate(fromOld, '/moved/project');
              yield* store.append(id, [say('two')]);
              yield* store.flush(id);
            }),
          );
          expect((yield* readMeta(root, 's1'))['cwd']).toBe('/moved/project');
        }),
      ),
    );

    it.effect('relocates a draft too, so it is first written in the new folder', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('draft'));
              yield* store.relocate(fromOld, '/moved/project');
              yield* store.append(SessionId.make('draft'), [say('one')]);
            }),
          );
          expect((yield* readMeta(root, 'draft'))['cwd']).toBe('/moved/project');
        }),
      ),
    );

    it.effect('leaves a session.json from a newer Spence untouched', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const newer = `${JSON.stringify({ version: 99, id: 'future', cwd: '/work/project' })}\n`;
          yield* Effect.promise(async () => {
            await mkdir(path.dirname(sessionFile(root, 'future')), { recursive: true });
            await writeFile(sessionFile(root, 'future'), newer);
          });
          yield* run(
            root,
            SessionStore.use((store) => store.relocate(fromOld, '/moved/project')),
          );
          expect(yield* Effect.promise(() => readFile(sessionFile(root, 'future'), 'utf8'))).toBe(
            newer,
          );
        }),
      ),
    );
  });

  describe('clearCustomGroup', () => {
    it.effect(
      'unassigns Sessions in the matching Project and Custom group without deleting them',
      () =>
        withRoot((root) =>
          Effect.gen(function* () {
            const g1 = CustomGroupId.make('group-1');
            const g2 = CustomGroupId.make('group-2');
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                yield* store.createDraft({ ...meta('s1'), customGroupId: g1 });
                yield* store.append(SessionId.make('s1'), [say('one')]);
                yield* store.flush(SessionId.make('s1'));

                yield* store.createDraft({ ...meta('s2'), customGroupId: g2 });
                yield* store.append(SessionId.make('s2'), [say('two')]);
                yield* store.flush(SessionId.make('s2'));

                yield* store.createDraft({
                  ...meta('s3', { projectId: ProjectId.make('other-project') }),
                  customGroupId: g1,
                });
                yield* store.append(SessionId.make('s3'), [say('three')]);
                yield* store.flush(SessionId.make('s3'));
              }),
            );

            const projectId = meta('s1').projectId;
            yield* run(
              root,
              SessionStore.use((store) => store.clearCustomGroup(projectId, g1)),
            );

            const p1Listed = yield* run(
              root,
              SessionStore.use((store) => store.list(projectId)),
            );
            expect(p1Listed.find((s) => s.id === 's1')?.customGroupId).toBeUndefined();
            expect(p1Listed.find((s) => s.id === 's2')?.customGroupId).toBe(g2);

            const otherListed = yield* run(
              root,
              SessionStore.use((store) => store.list(ProjectId.make('other-project'))),
            );
            expect(otherListed.find((s) => s.id === 's3')?.customGroupId).toBe(g1);
          }),
        ),
    );
  });

  describe('setOptions', () => {
    const readMeta = (root: string, id: string) =>
      Effect.promise(() => readFile(path.join(root, 'sessions', id, 'session.json'), 'utf8')).pipe(
        Effect.map((text) => JSON.parse(text) as Record<string, unknown>),
      );

    it.effect("keeps a Session's Permission mode in session.json", () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const id = SessionId.make('s1');
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('s1'));
              yield* store.append(id, [say('one')]);
              yield* store.flush(id);
              yield* store.setOptions(id, { permissionMode: 'ask' });
            }),
          );
          expect((yield* readMeta(root, 's1'))['permissionMode']).toBe('ask');
        }),
      ),
    );

    it.effect('keeps a draft in memory, and writes its options with its first event', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const id = SessionId.make('draft');
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('draft'));
              yield* store.setOptions(id, { permissionMode: 'ask' });
              yield* store.flush(id);
              expect(yield* entries(path.join(root, 'sessions'))).toEqual([]);
              yield* store.append(id, [say('one')]);
            }),
          );
          expect((yield* readMeta(root, 'draft'))['permissionMode']).toBe('ask');
        }),
      ),
    );

    it.effect('remove deletes a kept Session from memory and disk, and drops drafts', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const kept = SessionId.make('kept');
          const draft = SessionId.make('draft');
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('kept'));
              yield* store.append(kept, [say('one')]);
              yield* store.flush(kept);
              yield* store.createDraft(meta('draft'));

              yield* store.remove(kept);
              yield* store.remove(draft);

              expect(yield* store.list(ProjectId.make('p1'))).toEqual([]);
              expect(yield* Effect.flip(store.get(kept))).toMatchObject({ reason: 'NotFound' });
              expect(yield* Effect.flip(store.get(draft))).toMatchObject({ reason: 'NotFound' });
            }),
          );
          expect(yield* entries(path.join(root, 'sessions'))).toEqual([]);
        }),
      ),
    );

    it.effect('listAll returns kept SessionMeta across all projects and skips drafts', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('s1', { projectId: ProjectId.make('p1') }));
              yield* store.append(SessionId.make('s1'), [say('one')]);
              yield* store.createDraft(meta('s2', { projectId: ProjectId.make('p2') }));
              yield* store.append(SessionId.make('s2'), [say('two')]);
              yield* store.createDraft(meta('draft', { projectId: ProjectId.make('p1') }));

              const all = yield* store.listAll;
              expect(all.map((m) => m.id).sort()).toEqual(['s1', 's2']);
            }),
          );
        }),
      ),
    );

    it.effect(
      'persists ComposerDraft across restarts for kept Sessions and ignores unprompted drafts',
      () =>
        withRoot((root) =>
          Effect.gen(function* () {
            const keptId = SessionId.make('s-kept');
            const unpromptedId = SessionId.make('s-draft');
            const draft = {
              text: 'finish the migration',
              images: [{ name: 'shot.png', mimeType: 'image/png', data: 'AQID' }],
              quotes: [{ text: 'quoted snippet' }],
              diffComments: [
                {
                  id: 'dc-1',
                  path: 'src/app.ts',
                  side: 'new' as const,
                  startLine: 10,
                  endLine: 12,
                  snippet: 'const ok = true;',
                  body: 'Check null case',
                  turnId: TurnId.make('turn-1'),
                },
              ],
            };
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                yield* store.createDraft(meta('s-kept'));
                yield* store.append(keptId, [say('hello')]);
                yield* store.flush(keptId);
                yield* store.createDraft(meta('s-draft'));

                expect(yield* store.isKept(keptId)).toBe(true);
                expect(yield* store.isKept(unpromptedId)).toBe(false);

                yield* store.saveComposerDraft(keptId, draft);
                yield* store.saveComposerDraft(unpromptedId, draft);
              }),
            );
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                const loaded = yield* store.loadComposerDrafts;
                expect(loaded.get(keptId)).toEqual(draft);
                expect(loaded.has(unpromptedId)).toBe(false);

                yield* store.saveComposerDraft(keptId, undefined);
              }),
            );
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                const loaded = yield* store.loadComposerDrafts;
                expect(loaded.has(keptId)).toBe(false);
              }),
            );
          }),
        ),
    );

    it.effect('persists contextUsage in SessionMeta across restarts and allows clearing it', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const id = SessionId.make('s1');
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('s1'));
              yield* store.append(id, [say('one')]);
              yield* store.updateMeta(id, (current) => ({
                ...current,
                contextUsage: { used: 24_000, capacity: 200_000 },
              }));
              yield* store.flush(id);
            }),
          );
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              expect((yield* store.get(id)).contextUsage).toEqual({
                used: 24_000,
                capacity: 200_000,
              });
              yield* store.updateMeta(id, ({ contextUsage: _drop, ...rest }) => rest);
              yield* store.flush(id);
            }),
          );
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              expect((yield* store.get(id)).contextUsage).toBeUndefined();
            }),
          );
        }),
      ),
    );

    it.effect(
      'migrates v1 session.json to v2 Agent contexts without fabricating missing fields',
      () =>
        withRoot((root) =>
          Effect.gen(function* () {
            const id = SessionId.make('legacy-1');
            const dir = path.join(root, 'sessions', id);
            yield* Effect.promise(() => mkdir(dir, { recursive: true }));
            yield* Effect.promise(() =>
              writeFile(
                path.join(dir, 'session.json'),
                JSON.stringify({
                  version: 1,
                  id,
                  projectId,
                  cwd: '/work/project',
                  agentId: 'claude',
                  autoTitle: 'Legacy session',
                  autoTitleIsPlaceholder: false,
                  createdAt: 1000,
                  lastActivityAt: 2000,
                  acpSessionIds: ['acp-old-1', 'acp-old-2'],
                  permissionMode: 'auto',
                }),
              ),
            );
            // Legacy v1 TurnStarted without agentId and TurnEnded without actualModel.
            yield* Effect.promise(() =>
              writeFile(
                path.join(dir, 'transcript.jsonl'),
                [
                  JSON.stringify({
                    seq: 1,
                    at: 1000,
                    item: { _tag: 'TurnStarted', turnId: 'turn-1', permissionMode: 'auto' },
                  }),
                  JSON.stringify({
                    seq: 2,
                    at: 1500,
                    item: { _tag: 'TurnEnded', turnId: 'turn-1', outcome: { _tag: 'done' } },
                  }),
                ].join('\n') + '\n',
              ),
            );

            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                const migrated = yield* store.get(id);
                expect(migrated.agentId).toBe('claude');
                expect(migrated.model).toBeUndefined();
                expect(migrated.memoryLost).toBeUndefined();
                expect(migrated.contexts).toHaveLength(1);
                expect(migrated.activeContextId).toBe(migrated.contexts[0]?.id);
                expect(migrated.contexts[0]).toMatchObject({
                  agentId: 'claude',
                  acpSessionIds: ['acp-old-1', 'acp-old-2'],
                  createdAt: 1000,
                });
                expect(migrated.contexts[0]?.retiredAt).toBeUndefined();

                const events = yield* store.replay(id);
                expect(events[0]?.item).toEqual({
                  _tag: 'TurnStarted',
                  turnId: TurnId.make('turn-1'),
                  permissionMode: 'auto',
                });
                expect(events[1]?.item).toEqual({
                  _tag: 'TurnEnded',
                  turnId: TurnId.make('turn-1'),
                  outcome: { _tag: 'done' },
                });
              }),
            );

            const onDiskMeta = yield* readMeta(root, id);
            expect(onDiskMeta['version']).toBe(2);
            expect(onDiskMeta['acpSessionIds']).toBeUndefined();
          }),
        ),
    );

    it.effect(
      'startContext retires the active context and scopes addAcpSession to the new context',
      () =>
        withRoot((root) =>
          Effect.gen(function* () {
            const id = SessionId.make('s1');
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                yield* store.createDraft(meta('s1'));
                yield* store.append(id, [say('one')]);
                yield* store.startContext(id, AgentId.make('claude'));
                yield* store.addAcpSession(id, AcpSessionId.make('acp-2'));
                yield* store.flush(id);
              }),
            );
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                const loaded = yield* store.get(id);
                expect(loaded.contexts).toHaveLength(2);
                expect(loaded.contexts[0]?.acpSessionIds).toEqual(['acp-1']);
                expect(loaded.contexts[0]?.retiredAt).toBeTypeOf('number');
                expect(loaded.contexts[1]?.id).toBe(loaded.activeContextId);
                expect(loaded.contexts[1]?.acpSessionIds).toEqual(['acp-2']);
                expect(loaded.contexts[1]?.retiredAt).toBeUndefined();
              }),
            );
          }),
        ),
    );

    it.effect('persists memoryLost across restarts until cleared', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const id = SessionId.make('s1');
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('s1'));
              yield* store.append(id, [say('one')]);
              yield* store.setMemoryLost(id, true);
              yield* store.flush(id);
            }),
          );
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              expect((yield* store.get(id)).memoryLost).toBe(true);
              yield* store.setMemoryLost(id, false);
              yield* store.flush(id);
            }),
          );
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              expect((yield* store.get(id)).memoryLost).toBeUndefined();
            }),
          );
        }),
      ),
    );

    it.effect(
      'persists failed HandoffAttempts across restarts and deletes them with the Session',
      () =>
        withRoot((root) =>
          Effect.gen(function* () {
            const id = SessionId.make('s1');
            const attempt: HandoffAttempt = {
              id: HandoffAttemptId.make('attempt-1'),
              kind: 'switch',
              status: 'failed',
              createdAt: Timestamp.make(2),
              sourceEndpoint: {
                sessionId: id,
                turnId: TurnId.make('t1'),
                turnNumber: 1,
                seq: 1,
                messageCount: 1,
              },
              targetAgentId: AgentId.make('codex'),
              targetAgentName: 'Codex',
              targetModel: 'gpt-5',
              summary: 'Goal: test handoff',
              selectedImageIds: [],
              messages: [
                {
                  _tag: 'Message',
                  id: MessageId.make('m1'),
                  turnId: TurnId.make('handoff-1'),
                  role: 'user',
                  parts: [{ _tag: 'text', text: 'Acknowledge' }],
                },
              ],
              steps: [
                {
                  _tag: 'Step',
                  id: StepId.make('st1'),
                  turnId: TurnId.make('handoff-1'),
                  kind: 'edit',
                  title: 'Edit file.ts',
                  status: 'done',
                  files: ['file.ts'],
                  diffs: [],
                  output: '',
                },
              ],
              diskStateNote: 'Destination edited files before failing.',
              failureReason: 'Destination ran an unexpected step instead of acknowledging.',
            };

            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                yield* store.createDraft(meta('s1'));
                yield* store.append(id, [say('one')]);
                yield* store.flush(id);
                yield* store.saveHandoffAttempt(id, attempt);
              }),
            );

            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                const attempts = yield* store.listHandoffAttempts(id);
                expect(attempts).toEqual([attempt]);
                yield* store.remove(id);
                expect(yield* store.listHandoffAttempts(id)).toEqual([]);
              }),
            );
          }),
        ),
    );

    it.effect(
      'keeps an announced Worker identity before any transcript and deduplicates it after restart',
      () =>
        withRoot((root) =>
          Effect.gen(function* () {
            const parentId = SessionId.make('parent-1');
            const worker = { ...meta('worker-1'), parentSessionId: parentId };
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                expect(
                  (yield* store.ensureWorker(worker, 'native-child', worker.activeContextId)).id,
                ).toBe(worker.id);
              }),
            );
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                const duplicate = { ...worker, id: SessionId.make('worker-2') };
                expect(
                  (yield* store.ensureWorker(duplicate, 'native-child', worker.activeContextId)).id,
                ).toBe(worker.id);
                expect((yield* store.get(worker.id)).parentSessionId).toBe(parentId);
                expect((yield* store.listAll).map((entry) => entry.id)).toEqual([worker.id]);
                const next = yield* store.ensureWorker(
                  duplicate,
                  'native-child',
                  AgentContextId.make('ctx-2'),
                );
                expect(next.id).toBe(duplicate.id);
                const collision = yield* store
                  .ensureWorker(worker, 'another-child', worker.activeContextId)
                  .pipe(Effect.flip);
                expect(collision.reason).toBe('Busy');
              }),
            );
          }),
        ),
    );

    it.effect('keeps Workers out of the Project Session list after restart', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const parentId = SessionId.make('parent-1');
          const workerId = SessionId.make('worker-1');
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft(meta('parent-1'));
              yield* store.append(parentId, [say('parent')]);
              yield* store.flush(parentId);
              yield* store.createDraft({ ...meta('worker-1'), parentSessionId: parentId });
              yield* store.append(workerId, [say('worker')]);
              yield* store.flush(workerId);
            }),
          );
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              expect(
                (yield* store.list(meta('parent-1').projectId)).map((item) => item.id),
              ).toEqual([parentId]);
              expect((yield* store.get(workerId)).parentSessionId).toBe(parentId);
            }),
          );
        }),
      ),
    );

    it.effect('persists the immediate Parent Session of a Worker across restart', () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const workerId = SessionId.make('worker-1');
          const parentId = SessionId.make('parent-1');
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              yield* store.createDraft({ ...meta('worker-1'), parentSessionId: parentId });
              yield* store.append(workerId, [say('worker message')]);
              yield* store.flush(workerId);
            }),
          );
          yield* run(
            root,
            Effect.gen(function* () {
              const store = yield* SessionStore;
              expect((yield* store.get(workerId)).parentSessionId).toBe(parentId);
            }),
          );
        }),
      ),
    );

    it.effect(
      'persists ForkLineage on a Fork and reciprocal forks on the source across restart',
      () =>
        withRoot((root) =>
          Effect.gen(function* () {
            const sourceId = SessionId.make('source-1');
            const forkId = SessionId.make('fork-1');
            const turnId = TurnId.make('turn-2');

            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                yield* store.createDraft({
                  ...meta('source-1'),
                  forks: [{ forkSessionId: forkId, sourceTurnId: turnId, forkTitle: 'Fork of s1' }],
                });
                yield* store.append(sourceId, [say('source message')]);
                yield* store.flush(sourceId);

                yield* store.createDraft({
                  ...meta('fork-1'),
                  forkLineage: {
                    sourceSessionId: sourceId,
                    sourceTurnId: turnId,
                    sourceTurnNumber: 2,
                    sourceTitle: 'Source Session',
                  },
                });
                yield* store.append(forkId, [say('fork setup')]);
                yield* store.flush(forkId);
              }),
            );

            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                const source = yield* store.get(sourceId);
                const fork = yield* store.get(forkId);
                expect(source.forks).toEqual([
                  { forkSessionId: forkId, sourceTurnId: turnId, forkTitle: 'Fork of s1' },
                ]);
                expect(fork.forkLineage).toEqual({
                  sourceSessionId: sourceId,
                  sourceTurnId: turnId,
                  sourceTurnNumber: 2,
                  sourceTitle: 'Source Session',
                });
              }),
            );
          }),
        ),
    );
    it.effect(
      'folds statusFold incrementally across appends and cold reloads without reading blobs',
      () =>
        withRoot((root) =>
          Effect.gen(function* () {
            const id = SessionId.make('fold-1');
            const reqId = PermissionRequestId.make('perm-1');
            const turn2 = TurnId.make('turn-2');
            yield* run(
              root,
              Effect.gen(function* () {
                const store = yield* SessionStore;
                yield* store.createDraft(meta('fold-1'));
                expect((yield* store.statusFold(id)).empty).toBe(true);

                yield* store.append(id, [
                  {
                    _tag: 'TurnStarted',
                    turnId,
                    agentId: AgentId.make('claude'),
                    permissionMode: 'ask',
                  },
                  {
                    _tag: 'Message',
                    id: MessageId.make('m-img'),
                    turnId,
                    role: 'user',
                    parts: [{ _tag: 'image', mimeType: 'image/png', data: 'aGVsbG8=' }],
                  },
                  {
                    _tag: 'PermissionRequest',
                    id: reqId,
                    turnId,
                    stepId: StepId.make('step-1'),
                    options: [{ id: 'allow', label: 'Allow', kind: 'allowOnce' }],
                    state: { _tag: 'pending' },
                  },
                ]);
                const pendingFold = yield* store.statusFold(id);
                expect(pendingFold.empty).toBe(false);
                expect(pendingFold.openTurn).toBe(turnId);
                expect(pendingFold.pendingPermissions.has(reqId)).toBe(true);

                yield* store.append(id, [
                  {
                    _tag: 'PermissionRequest',
                    id: reqId,
                    turnId,
                    stepId: StepId.make('step-1'),
                    options: [{ id: 'allow', label: 'Allow', kind: 'allowOnce' }],
                    state: { _tag: 'answered', optionId: 'allow', by: 'user' },
                  },
                  { _tag: 'TurnEnded', turnId, outcome: { _tag: 'done' } },
                ]);
                const settledFold = yield* store.statusFold(id);
                expect(settledFold.openTurn).toBeUndefined();
                expect(settledFold.pendingPermissions.size).toBe(0);
                expect(settledFold.lastTurn).toEqual({ turnId, outcome: 'done' });
                expect(settledFold.lastFailed).toBe(false);

                yield* store.append(id, [
                  {
                    _tag: 'TurnStarted',
                    turnId: turn2,
                    agentId: AgentId.make('claude'),
                    permissionMode: 'auto',
                  },
                  {
                    _tag: 'Message',
                    id: MessageId.make('m-ask'),
                    turnId: turn2,
                    role: 'user',
                    parts: [{ _tag: 'text', text: 'Need decision' }],
                    from: {
                      sessionId: SessionId.make('worker-1'),
                      title: 'Worker',
                      needsUser: true,
                    },
                  },
                  {
                    _tag: 'TurnEnded',
                    turnId: turn2,
                    outcome: { _tag: 'failed', reason: 'agentError', detail: 'boom' },
                  },
                ]);
                const failedFold = yield* store.statusFold(id);
                expect(failedFold.asked).toBe(true);
                expect(failedFold.lastFailed).toBe(true);
                expect(failedFold.lastTurn).toEqual({ turnId: turn2, outcome: 'failed' });

                yield* store.flush(id);
              }),
            );

            // Restart against a Store whose getBlob dies and readLines counts reads per file.
            let blobReads = 0;
            let transcriptReads = 0;
            const spyStore = Layer.effect(
              Store,
              Effect.gen(function* () {
                const base = yield* Store;
                return Store.of({
                  ...base,
                  getBlob: (dir, hash) => {
                    blobReads += 1;
                    return base.getBlob(dir, hash);
                  },
                  readLines: (file, schema) => {
                    if (file.endsWith('transcript.jsonl')) transcriptReads += 1;
                    return base.readLines(file, schema);
                  },
                });
              }),
            ).pipe(Layer.provide(layerStore(root)));

            yield* Effect.gen(function* () {
              const store = yield* SessionStore;
              const cold = yield* store.statusFold(id);
              expect(cold.empty).toBe(false);
              expect(cold.asked).toBe(true);
              expect(cold.lastFailed).toBe(true);
              expect(cold.lastTurn).toEqual({ turnId: turn2, outcome: 'failed' });
              expect(blobReads).toBe(0);
              expect(transcriptReads).toBe(1);

              // Second call uses in-memory cache without re-reading transcript.jsonl.
              yield* store.statusFold(id);
              expect(transcriptReads).toBe(1);
              expect(blobReads).toBe(0);

              // ContextCleared resets asked, lastFailed, and lastTurn.
              yield* store.append(id, [{ _tag: 'ContextCleared', reason: 'cleared' }]);
              const cleared = yield* store.statusFold(id);
              expect(cleared.asked).toBe(false);
              expect(cleared.lastFailed).toBe(false);
              expect(cleared.lastTurn).toBeUndefined();
            }).pipe(Effect.provide(layerSessionStore.pipe(Layer.provide(spyStore))), Effect.scoped);
          }),
        ),
    );
  });

  it.effect('round-trips QuotePart in transcript storage across restarts', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const id = SessionId.make('s-quote');
        const quotedMessage: TranscriptItem = {
          _tag: 'Message',
          id: MessageId.make('m-quote'),
          turnId,
          role: 'user',
          parts: [
            {
              _tag: 'quote',
              text: 'Highlighted snippet',
              messageId: MessageId.make('m-agent-1'),
            },
            { _tag: 'text', text: 'Explain this part' },
          ],
        };
        yield* run(
          root,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            yield* store.createDraft(meta('s-quote'));
            yield* store.append(id, [quotedMessage]);
            yield* store.flush(id);
          }),
        );
        yield* run(
          root,
          Effect.gen(function* () {
            const store = yield* SessionStore;
            const replayed = yield* store.replay(id);
            expect(replayed.map((event) => event.item)).toEqual([quotedMessage]);
          }),
        );
      }),
    ),
  );
});
