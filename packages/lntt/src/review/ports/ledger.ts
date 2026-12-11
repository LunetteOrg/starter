// Ledger: what lntt review keeps of each branch between rounds, its state and its closed findings.
// The adapters: the files of the place the operator, the project or the clone names
// (../adapters/ledger-fs.ts), and a map in memory (../adapters/ledger-memory.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { ClosedFinding } from '../domain/ledger.ts'
import type { SavedText } from '../domain/saved.ts'
import type { ReviewState } from '../domain/state.ts'

// The ledger could not be found, read or written: reported by its message.
export class LedgerFailed extends Data.TaggedError('LedgerFailed')<{ message: string }> {}

type Asked<A> = Effect.Effect<A, LedgerFailed>

export class Ledger extends Context.Service<
  Ledger,
  {
    // Finds where the branches are kept, and takes in what an older lntt left elsewhere. Every other
    // operation does it first when it has not been done.
    readonly ready: Asked<void>
    // A branch's state and its closed findings as saved; null when there is none.
    readonly state: (branch: string) => Asked<SavedText | null>
    readonly closed: (branch: string) => Asked<SavedText | null>
    readonly saveState: (state: ReviewState) => Asked<void>
    readonly saveClosed: (branch: string, closed: ClosedFinding[]) => Asked<void>
    // Removes one; false when there was none.
    readonly removeState: (branch: string) => Asked<boolean>
    readonly removeClosed: (branch: string) => Asked<boolean>
    // The branches that have either, one that cannot be read included.
    readonly branches: Asked<string[]>
  }
>()('@lntt/lntt/review/Ledger') {}
