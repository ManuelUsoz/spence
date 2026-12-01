import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import { ProjectId } from '../projects/projects.rpc';

export const TerminalId = Schema.String.pipe(Schema.brand('TerminalId')).annotate({
  identifier: 'TerminalId',
});
export type TerminalId = typeof TerminalId.Type;

/** A user pty of a Project. `exitCode` is null while it runs. */
export const TerminalInfo = Schema.Struct({
  id: TerminalId,
  projectId: ProjectId,
  title: Schema.String,
  cwd: Schema.String,
  running: Schema.Boolean,
  exitCode: Schema.NullOr(Schema.Number),
}).annotate({ identifier: 'TerminalInfo' });
export type TerminalInfo = typeof TerminalInfo.Type;

/** `NotFound`: no such Terminal. `SpawnFailed`: the pty could not start. `Exited`: the Terminal is not running. */
export class TerminalsError extends Schema.TaggedError<TerminalsError>()('TerminalsError', {
  reason: Schema.Literals(['NotFound', 'SpawnFailed', 'Exited']),
  detail: Schema.String,
}) {}

export const TerminalsRpcs = RpcGroup.make(
  Rpc.make('Terminals.list', {
    payload: { projectId: ProjectId },
    success: Schema.Array(TerminalInfo),
    error: TerminalsError,
  }),
  Rpc.make('Terminals.create', {
    payload: { projectId: ProjectId, cols: Schema.Number, rows: Schema.Number },
    success: TerminalInfo,
    error: TerminalsError,
  }),
  Rpc.make('Terminals.write', {
    payload: { id: TerminalId, data: Schema.String },
    error: TerminalsError,
  }),
  Rpc.make('Terminals.resize', {
    payload: { id: TerminalId, cols: Schema.Number, rows: Schema.Number },
    error: TerminalsError,
  }),
  Rpc.make('Terminals.kill', {
    payload: { id: TerminalId },
    error: TerminalsError,
  }),
  /** The scrollback first, then live output until the Terminal is killed. */
  Rpc.make('Terminals.output', {
    payload: { id: TerminalId },
    success: Schema.String,
    error: TerminalsError,
    stream: true,
  }),
);
