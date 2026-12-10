// PullRequests: the texts of a pull request the `body` area reads. The adapters are
// ../adapters/github.ts (PullRequestsGitHub) and ../adapters/memory.ts (PullRequestsMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { CheckFailed } from './project-tree.ts'

export class PullRequests extends Context.Service<
  PullRequests,
  {
    // Pull request `number`, the current branch's when none is given: its number, its body and the
    // branch it comes from.
    readonly read: (
      number?: number,
    ) => Effect.Effect<{ number: number; body: string | null; headRefName: string }, CheckFailed>
    // The comments of pull request `number`, oldest first.
    readonly comments: (number: number) => Effect.Effect<{ id: number; body: string }[], CheckFailed>
  }
>()('@lntt/lntt/check/PullRequests') {}
