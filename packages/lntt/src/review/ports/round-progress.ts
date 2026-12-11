// RoundProgress: what a running command says of itself to whoever watches it (the band of the Lunette
// plugin, the review skill), one event after the other. The adapters: the progress file of the
// worktree (../adapters/round-progress-file.ts), and a list in memory
// (../adapters/round-progress-memory.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// The last command's progress could not be removed.
export class ProgressFailed extends Data.TaggedError('ProgressFailed')<{ message: string }> {}

export class RoundProgress extends Context.Service<
  RoundProgress,
  {
    // The command starts its own progress, before anything that can stop it, so an error is never
    // read as the end of the round before. Once started, emit adds one event, with its time; neither
    // ever fails, and emit adds nothing before a start.
    readonly start: Effect.Effect<void>
    readonly started: Effect.Effect<boolean>
    readonly emit: (event: Record<string, unknown>) => Effect.Effect<void>
    // Removes what the last command left; false when there is nothing.
    readonly remove: Effect.Effect<boolean, ProgressFailed>
  }
>()('@lntt/lntt/review/RoundProgress') {}
