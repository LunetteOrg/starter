// What the command was given on stdin, read to its end: a port shared by the areas whose command
// takes stdin as an input (a text, the lines git gives a hook). The live adapter is
// platform/stdin.ts (StdinLive), with StdinMemory beside it for a spec.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// Stdin could not be read (a directory, a closed descriptor): said by its message.
export class StdinUnread extends Data.TaggedError('StdinUnread')<{ message: string }> {}

export class Stdin extends Context.Service<
  Stdin,
  {
    // Stdin to its end.
    readonly read: Effect.Effect<string, StdinUnread>
    // Whether stdin is a terminal: nothing was piped to it.
    readonly isTerminal: Effect.Effect<boolean>
  }
>()('@lntt/lntt/ports/Stdin') {}
