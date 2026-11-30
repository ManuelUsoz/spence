import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';

export class DebugBundleError extends Schema.TaggedError<DebugBundleError>()('DebugBundleError', {
  reason: Schema.Literals(['SaveFailed']),
  detail: Schema.String,
}) {}

export const DebugBundleRpcs = RpcGroup.make(
  Rpc.make('DebugBundle.export', {
    success: Schema.Literals(['saved', 'cancelled']),
    error: DebugBundleError,
  }),
);
