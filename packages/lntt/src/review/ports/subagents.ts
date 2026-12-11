// Subagents: the agents of a round shown as subagents of the session that started it. The adapters:
// Orca's sidebar (../adapters/subagents-orca.ts), and a list in memory
// (../adapters/subagents-memory.ts).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type * as Scope from 'effect/Scope'

// What the reporter of a round calls, synchronously, as each agent starts and ends.
export interface RoundSubagents {
  start(id: string, label: string): void
  stop(id: string, label: string, message: string): void
}

export class Subagents extends Context.Service<
  Subagents,
  {
    // The subagents of a round working in `root`, those still running stopped with the scope; null
    // where nothing shows them.
    readonly open: (root: string) => Effect.Effect<RoundSubagents | null, never, Scope.Scope>
  }
>()('@lntt/lntt/review/Subagents') {}
