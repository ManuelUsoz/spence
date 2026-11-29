import { Context, Effect, Layer, PubSub } from 'effect';

export class BindingEvents extends Context.Service<BindingEvents, PubSub.PubSub<void>>()(
  'issue-trackers/BindingEvents',
) {}
export const layerBindingEvents = Layer.effect(BindingEvents, PubSub.unbounded<void>());
export const notifyBindingEvents = Effect.gen(function* () {
  const events = yield* Effect.serviceOption(BindingEvents);
  if (events._tag === 'Some') yield* PubSub.publish(events.value, undefined);
});
