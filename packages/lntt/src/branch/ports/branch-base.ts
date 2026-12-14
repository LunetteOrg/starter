// BranchBase: the base a branch is compared with or started from, found one way by lntt worktree
// start, lntt review and lntt ci local (docs/adr/worktree-tooling.md), in the branch area's terms
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms). The adapters of the areas that need a
// base take it when their layer is built. The adapters are ../adapters/branch-base-git.ts
// (BranchBaseGit: git's refs and, for the open candidate, GitHub) and ../adapters/memory.ts
// (BranchBaseMemory, for the specs).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { Base, BaseFor, CandidateRules } from '../domain/base.ts'

// A base the clone or GitHub cannot give: a ref not fetched, a --base that names nothing, a git or
// a gh that fails. Said by its message.
export class BaseError extends Data.TaggedError('BaseError')<{ message: string }> {}

export class BranchBase extends Context.Service<
  BranchBase,
  {
    // The base of the branch, from the project's delivery.candidate (null: none) and GitHub: the open
    // candidate when there is one, else the default branch, always as the remote's copy.
    readonly of: (candidate: CandidateRules | null, kind: BaseFor) => Effect.Effect<Base, BaseError>
    // The ref of a branch --base names: `origin/<branch>` when the clone has it, else `<branch>`,
    // else null.
    readonly named: (branch: string) => Effect.Effect<string | null, BaseError>
    // `origin/<branch>`; one the clone has not fetched is a BaseError, never the local branch.
    readonly remote: (branch: string) => Effect.Effect<string, BaseError>
    // The branch pull requests go into: delivery.candidate.base, else origin/HEAD's, else main.
    readonly defaultBranch: (candidate: CandidateRules | null) => Effect.Effect<string, BaseError>
    // The branch origin/HEAD points at, else main.
    readonly repositoryDefault: Effect.Effect<string, BaseError>
    // The candidate under `prefix` whose remote branch points at HEAD, the highest when several do;
    // null when none does.
    readonly candidateAtHead: (prefix: string) => Effect.Effect<string | null, BaseError>
  }
>()('@lntt/lntt/branch/BranchBase') {}
