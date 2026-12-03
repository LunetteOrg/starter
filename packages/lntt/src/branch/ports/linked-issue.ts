// LinkedIssue: the issue the session's host linked to the worktree, which `lntt branch rename`
// builds a name from when the branch's own name holds none. The adapters are
// ../adapters/orca.ts (LinkedIssueOrca: Orca's worktree, nothing elsewhere) and
// ../adapters/memory.ts (LinkedIssueMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'

export class LinkedIssue extends Context.Service<
  LinkedIssue,
  {
    // The linked issue; null when the host links none or does not say, whatever the reason.
    readonly issue: Effect.Effect<number | null>
  }
>()('@lntt/lntt/branch/LinkedIssue') {}
