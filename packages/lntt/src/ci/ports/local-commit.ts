// The LocalCommit port: the commit a local run checks, as this clone knows it. ci:local never
// fetches: the base is a ref of this clone, and the report names it.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { CandidateConfig } from '../domain/candidate-config.ts'
import type { Event, EventName, EventOptions } from '../domain/event.ts'

// `lntt ci` cannot start or go on, in one line: git refuses, the working tree has uncommitted
// changes, the clone does not have the base; and, of the ports that read what the commit holds
// (CiFiles, CircleCi), a workflow that does not parse or a CircleCI configuration the CLI refuses.
export class CiFailed extends Data.TaggedError('CiFailed')<{ message: string }> {}

// The base of a run no --base names: its branch, the ref to diff against, and what to say when it
// may be the wrong one.
export interface LocalBase {
  branch: string
  ref: string
  warning: string | null
}

export class LocalCommit extends Context.Service<
  LocalCommit,
  {
    // The root of the working tree.
    readonly root: Effect.Effect<string, CiFailed>
    // The changes not committed, one line each; '' for a clean working tree.
    readonly uncommitted: Effect.Effect<string, CiFailed>
    // The repository every worktree of it shares, as a path.
    readonly repository: Effect.Effect<string, CiFailed>
    // For a pull request, the base every lntt command resolves; for a push, the default branch.
    readonly base: (event: EventName, candidate: CandidateConfig | null) => Effect.Effect<LocalBase, CiFailed>
    readonly event: (name: EventName, base: string, options?: EventOptions) => Effect.Effect<Event>
    // Files changed from the merge base with `branch` to HEAD; null without a local ref.
    readonly changedAgainst: (branch: string) => Effect.Effect<string[] | null>
  }
>()('@lntt/lntt/ci/LocalCommit') {}
