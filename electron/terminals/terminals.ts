import { randomUUID } from 'node:crypto';
import { Context, Effect, Layer, Queue, Stream } from 'effect';
import * as pty from 'node-pty';
import type { ProjectId } from '../../src/shared/projects/projects.rpc';
import {
  TerminalId,
  TerminalsError,
  type TerminalInfo,
} from '../../src/shared/terminals/terminals.rpc';
import { execStdout, system32 } from '../agents/exec';
import { MergedPath } from '../agents/merged-path';
import { Projects } from '../projects/projects';

/** The most output a Terminal keeps to replay when the page is opened again. */
export const SCROLLBACK_CHARS = 256 * 1024;

export interface TerminalShell {
  readonly file: string;
  readonly args: ReadonlyArray<string>;
}

export class Terminals extends Context.Service<
  Terminals,
  {
    readonly list: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<TerminalInfo>>;
    readonly create: (
      projectId: ProjectId,
      cols: number,
      rows: number,
    ) => Effect.Effect<TerminalInfo, TerminalsError>;
    readonly write: (id: TerminalId, data: string) => Effect.Effect<void, TerminalsError>;
    readonly resize: (
      id: TerminalId,
      cols: number,
      rows: number,
    ) => Effect.Effect<void, TerminalsError>;
    readonly kill: (id: TerminalId) => Effect.Effect<void, TerminalsError>;
    /** The scrollback first, then live output until the Terminal ends. */
    readonly output: (id: TerminalId) => Stream.Stream<string, TerminalsError>;
    /** Current Terminal metadata and scrollback buffer for context snapshots. */
    readonly getSnapshot: (
      id: TerminalId,
    ) => Effect.Effect<
      { readonly info: TerminalInfo; readonly scrollback: string },
      TerminalsError
    >;
  }
>()('terminals/Terminals') {}

interface Live {
  readonly info: { -readonly [K in keyof TerminalInfo]: TerminalInfo[K] };
  readonly proc: pty.IPty;
  scrollback: string;
  readonly listeners: Set<(data: string | null) => void>;
}

const defaultShell = (): TerminalShell =>
  process.platform === 'win32'
    ? { file: 'powershell.exe', args: [] }
    : { file: process.env['SHELL'] ?? '/bin/sh', args: [] };

const notFound = (id: string) =>
  new TerminalsError({ reason: 'NotFound', detail: `No terminal ${id}` });

const clamp = (n: number, fallback: number) =>
  Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 1000) : fallback;

const withPath = (merged: string): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k.toUpperCase() !== 'PATH') env[k] = v;
  }
  env[process.platform === 'win32' ? 'Path' : 'PATH'] = merged;
  env['TERM'] = 'xterm-256color';
  return env;
};

const killTree = Effect.fnUntraced(function* (live: Live) {
  const pid = live.proc.pid;
  if (live.info.running) {
    if (process.platform === 'win32') {
      yield* execStdout(
        system32(process.env, 'taskkill.exe'),
        ['/T', '/F', '/PID', String(pid)],
        process.env,
        5_000,
      ).pipe(Effect.ignore);
    } else {
      yield* Effect.sync(() => {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          // The group is already gone.
        }
      });
    }
  }
  // The tree is already gone on win32 (taskkill); a second kill there makes node-pty throw from its worker.
  if (process.platform !== 'win32') {
    yield* Effect.sync(() => {
      try {
        live.proc.kill();
      } catch {
        // Already dead.
      }
    });
  }
});

export const makeTerminals = Effect.fnUntraced(function* (shell: TerminalShell = defaultShell()) {
  const projects = yield* Projects;
  const mergedPath = yield* MergedPath;
  const all = new Map<string, Live>();

  yield* Effect.addFinalizer(() =>
    Effect.forEach([...all.values()], killTree, { concurrency: 'unbounded', discard: true }),
  );

  const get = (id: string): Effect.Effect<Live, TerminalsError> => {
    const live = all.get(id);
    return live === undefined ? Effect.fail(notFound(id)) : Effect.succeed(live);
  };
  const running = (id: string) =>
    Effect.flatMap(get(id), (live) =>
      live.info.running
        ? Effect.succeed(live)
        : Effect.fail(new TerminalsError({ reason: 'Exited', detail: `Terminal ${id} exited` })),
    );

  const create = Effect.fn('Terminals.create')(function* (
    projectId: ProjectId,
    cols: number,
    rows: number,
  ) {
    const project = yield* projects
      .check(projectId)
      .pipe(
        Effect.mapError(
          () => new TerminalsError({ reason: 'NotFound', detail: `No Project ${projectId}` }),
        ),
      );
    const merged = yield* mergedPath.get;
    const id = TerminalId.make(randomUUID());
    const proc = yield* Effect.try({
      try: () =>
        pty.spawn(shell.file, [...shell.args], {
          name: 'xterm-256color',
          cwd: project.path,
          cols: clamp(cols, 80),
          rows: clamp(rows, 24),
          env: withPath(merged),
        }),
      catch: (error) =>
        new TerminalsError({
          reason: 'SpawnFailed',
          detail: error instanceof Error ? error.message : String(error),
        }),
    });
    const live: Live = {
      info: {
        id,
        projectId,
        title: shell.file.split(/[\\/]/).pop() ?? shell.file,
        cwd: project.path,
        running: true,
        exitCode: null,
      },
      proc,
      scrollback: '',
      listeners: new Set(),
    };
    proc.onData((data) => {
      live.scrollback = (live.scrollback + data).slice(-SCROLLBACK_CHARS);
      for (const listener of live.listeners) listener(data);
    });
    proc.onExit(({ exitCode }) => {
      live.info.running = false;
      live.info.exitCode = exitCode;
      for (const listener of live.listeners) listener(null);
      live.listeners.clear();
    });
    all.set(id, live);
    return { ...live.info };
  });

  return Terminals.of({
    list: (projectId) =>
      Effect.sync(() =>
        [...all.values()].filter((l) => l.info.projectId === projectId).map((l) => ({ ...l.info })),
      ),
    create,
    write: (id, data) =>
      Effect.flatMap(running(id), (live) => Effect.sync(() => live.proc.write(data))),
    resize: (id, cols, rows) =>
      Effect.flatMap(running(id), (live) =>
        Effect.sync(() => {
          try {
            live.proc.resize(clamp(cols, 80), clamp(rows, 24));
          } catch {
            // The pty ended between the check and the call.
          }
        }),
      ),
    kill: (id) => Effect.flatMap(get(id), killTree),
    getSnapshot: (id) =>
      Effect.map(get(id), (live) => ({ info: { ...live.info }, scrollback: live.scrollback })),
    output: (id) =>
      Stream.unwrap(
        Effect.map(get(id), (live) =>
          Stream.callback<string>((queue) =>
            Effect.sync(() => {
              if (live.scrollback !== '') Queue.offerUnsafe(queue, live.scrollback);
              if (!live.info.running) {
                Queue.endUnsafe(queue);
                return;
              }
              const listener = (data: string | null) => {
                if (data === null) Queue.endUnsafe(queue);
                else Queue.offerUnsafe(queue, data);
              };
              live.listeners.add(listener);
            }),
          ),
        ),
      ),
  });
});

/** The service over a given shell (tests swap it); needs `Projects` and `MergedPath`. */
export const layerTerminalsWith = (shell?: TerminalShell) =>
  Layer.effect(Terminals, makeTerminals(shell));

export const layerTerminals = layerTerminalsWith();
