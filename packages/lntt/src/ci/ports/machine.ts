// The Machine port: the machine the run is on.

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'

// The containers running, and Testcontainers' among them; null when Docker does not answer.
export interface Containers {
  all: number | null
  testcontainers: number | null
}

export class Machine extends Context.Service<
  Machine,
  {
    readonly load: Effect.Effect<readonly number[]>
    readonly cores: number
    readonly containers: Effect.Effect<Containers>
    // The Node version lntt runs on (`v24.15.0`).
    readonly node: string
  }
>()('@lntt/lntt/ci/Machine') {}
