// The Signals port: the signals that stop a run from outside.

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'

export class Signals extends Context.Service<
  Signals,
  {
    // `effect`, interrupted by a signal that stops the process; the first one says what it stops.
    readonly stopping: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  }
>()('@lntt/lntt/ci/Signals') {}
