// BranchIssues: what a branch name reads of an issue (its title, labels and type), in the branch
// area's terms. The adapters are ../adapters/github.ts (BranchIssuesGitHub) and
// ../adapters/memory.ts (BranchIssuesMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { IssueData } from '../domain/convention.ts'
import type { BranchFailed } from './checkout.ts'

export class BranchIssues extends Context.Service<
  BranchIssues,
  {
    // Issue `number` of the repository the work is in.
    readonly read: (number: number) => Effect.Effect<IssueData, BranchFailed>
  }
>()('@lntt/lntt/branch/BranchIssues') {}
