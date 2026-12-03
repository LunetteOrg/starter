// Checkout: the branch the work is on, in the branch area's terms
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms). The use cases (../app/) read the
// current branch, the candidate a detached HEAD sits on, whether a name is taken, and rename the
// branch; they never run git. The adapters are ../adapters/git.ts (CheckoutGit) and
// ../adapters/memory.ts (CheckoutMemory, for the specs).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// An expected failure of `lntt branch`: a branch or an issue that cannot be read, a name that
// does not follow the convention, a configuration that does not validate. Said by its message,
// exit 1. Every port of the area fails with it.
export class BranchFailed extends Data.TaggedError('BranchFailed')<{ message: string }> {}

export class Checkout extends Context.Service<
  Checkout,
  {
    // The branch checked out; '' on a detached HEAD.
    readonly current: Effect.Effect<string, BranchFailed>
    // The candidate whose remote branch, under `prefix`, points at HEAD; null when none does.
    readonly candidateAtHead: (prefix: string) => Effect.Effect<string | null, BranchFailed>
    // Whether a local branch of that name exists.
    readonly exists: (name: string) => Effect.Effect<boolean, BranchFailed>
    // The current branch renamed to `name`.
    readonly rename: (name: string) => Effect.Effect<void, BranchFailed>
  }
>()('@lntt/lntt/branch/Checkout') {}
