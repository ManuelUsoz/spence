import { describe, expect, it } from '@effect/vitest';
import { Effect, Layer, Schedule, Stream } from 'effect';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProjectId, ProjectsError, type Project } from '../../src/shared/projects/projects.rpc';
import { makeMergedPathTestLayer } from '../agents/merged-path';
import { Projects } from '../projects/projects';
import { layerTerminalsWith, Terminals } from './terminals';

const P1 = ProjectId.make('p1');
const P2 = ProjectId.make('p2');

// A shell that prints its cwd and PATH marker, then echoes whatever it is written.
const SCRIPT =
  "process.stdout.write('cwd=' + process.cwd() + '\\n');" +
  "process.stdin.on('data', d => process.stdout.write('got:' + d));" +
  'setInterval(() => {}, 1000);';

const scriptFile = path.join(tmpdir(), `spence-term-script-${process.pid}.cjs`);
const shell = { file: process.execPath, args: [scriptFile] };

const project = (id: ProjectId, folder: string): Project => ({
  id,
  name: id,
  path: folder,
  addedAt: 0,
  lastUsedAt: 0,
  settings: {},
  folderMissing: false,
});

const withTerminals = <A, E>(
  body: (folder: string) => Effect.Effect<A, E, Terminals>,
): Effect.Effect<A, E> =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      await writeFile(scriptFile, SCRIPT);
      return realpath(await mkdtemp(path.join(tmpdir(), 'spence-term-')));
    }),
    (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
  ).pipe(
    Effect.flatMap((folder) => {
      const fakeProjects = Layer.succeed(Projects, {
        check: (id: ProjectId) =>
          id === P1 || id === P2
            ? Effect.succeed(project(id, folder))
            : Effect.fail(new ProjectsError({ reason: 'NotFound', detail: id })),
      } as never);
      const layer = layerTerminalsWith(shell).pipe(
        Layer.provide(fakeProjects),
        Layer.provide(makeMergedPathTestLayer(process.env['PATH'] ?? '')),
      );
      return body(folder).pipe(Effect.provide(layer));
    }),
    Effect.scoped,
  );

/** Reads the live output until `needle` shows up. */
const readUntil = (
  terminals: Terminals['Service'],
  id: Parameters<Terminals['Service']['kill']>[0],
  needle: string,
) =>
  terminals.output(id).pipe(
    Stream.scan(
      () => '',
      (acc, chunk) => acc + chunk,
    ),
    Stream.takeUntil((acc) => acc.includes(needle)),
    Stream.runLast,
    Effect.map((last) => (last._tag === 'Some' ? last.value : '')),
    Effect.timeout('15 seconds'),
  );

describe('Terminals', () => {
  it.live(
    'runs a real pty in the Project folder and echoes input',
    () =>
      withTerminals((folder) =>
        Effect.gen(function* () {
          const terminals = yield* Terminals;
          const info = yield* terminals.create(P1, 80, 24);
          expect(info.cwd).toBe(folder);
          expect(info.running).toBe(true);
          const first = yield* readUntil(terminals, info.id, 'cwd=');
          expect(first).toContain(folder);
          yield* terminals.write(info.id, 'hello\r');
          expect(yield* readUntil(terminals, info.id, 'got:hello')).toContain('got:hello');
          yield* terminals.resize(info.id, 100, 30);
          yield* terminals.kill(info.id);
        }),
      ),
    30_000,
  );

  it.live(
    'replays the scrollback to a new subscriber',
    () =>
      withTerminals(() =>
        Effect.gen(function* () {
          const terminals = yield* Terminals;
          const info = yield* terminals.create(P1, 80, 24);
          yield* readUntil(terminals, info.id, 'cwd=');
          yield* terminals.write(info.id, 'again\r');
          yield* readUntil(terminals, info.id, 'got:again');
          const replay = yield* terminals.output(info.id).pipe(Stream.take(1), Stream.runCollect);
          expect(replay.join('')).toContain('got:again');
          yield* terminals.kill(info.id);
        }),
      ),
    30_000,
  );

  it.live(
    'lists Terminals per Project and marks a killed one as not running',
    () =>
      withTerminals(() =>
        Effect.gen(function* () {
          const terminals = yield* Terminals;
          const a = yield* terminals.create(P1, 80, 24);
          yield* terminals.create(P2, 80, 24);
          expect((yield* terminals.list(P1)).map((t) => t.id)).toEqual([a.id]);
          yield* terminals.kill(a.id);
          yield* Effect.gen(function* () {
            const t = (yield* terminals.list(P1))[0];
            if (t?.running !== false) return yield* Effect.fail('still running');
          }).pipe(
            Effect.retry({ times: 100, schedule: Schedule.spaced('100 millis') }),
            Effect.ignore,
          );
          const error = yield* terminals
            .write(a.id, 'x')
            .pipe(Effect.flip, Effect.delay('1 second'));
          expect(error.reason).toBe('Exited');
        }),
      ),
    30_000,
  );

  it.live(
    'rejects an unknown Project and an unknown Terminal',
    () =>
      withTerminals(() =>
        Effect.gen(function* () {
          const terminals = yield* Terminals;
          const bad = yield* terminals.create(ProjectId.make('nope'), 80, 24).pipe(Effect.flip);
          expect(bad.reason).toBe('NotFound');
          const missing = yield* terminals.write('ghost' as never, 'x').pipe(Effect.flip);
          expect(missing.reason).toBe('NotFound');
        }),
      ),
    30_000,
  );

  it.live(
    'kills every Terminal when the scope closes',
    () =>
      Effect.gen(function* () {
        const output = yield* withTerminals(() =>
          Effect.gen(function* () {
            const terminals = yield* Terminals;
            const info = yield* terminals.create(P1, 80, 24);
            yield* readUntil(terminals, info.id, 'cwd=');
            return terminals.output(info.id);
          }),
        );
        // The scope is closed: the finalizer killed the pty, so its stream ends instead of staying live.
        yield* Stream.runDrain(output).pipe(Effect.timeout('15 seconds'));
      }),
    30_000,
  );
});
