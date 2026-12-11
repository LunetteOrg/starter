// KeepAwake: the machine kept from sleeping while this process runs, since a sleeping machine stops
// the round's agents. The adapters: macOS's caffeinate (../adapters/keep-awake-caffeinate.ts), and a
// record in memory (../adapters/keep-awake-memory.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// What keeps the machine awake is there and did not start.
export class KeepAwakeFailed extends Data.TaggedError('KeepAwakeFailed')<{ message: string }> {}

export class KeepAwake extends Context.Service<
  KeepAwake,
  {
    // Until this process ends, however it ends; nothing where the machine has no way to.
    readonly untilExit: Effect.Effect<void, KeepAwakeFailed>
  }
>()('@lntt/lntt/review/KeepAwake') {}
