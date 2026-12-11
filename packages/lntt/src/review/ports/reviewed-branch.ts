// ReviewedBranch: the branch under review, its commits, what they change, and the base it is compared
// with. The adapters: git and, for the open candidate, GitHub (../adapters/reviewed-branch-git.ts);
// a small history in memory (../adapters/reviewed-branch-memory.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { BranchRefs } from '../domain/prune.ts'

// The repository could not answer: reported by its message.
export class BranchUnread extends Data.TaggedError('BranchUnread')<{ message: string }> {}

type Asked<A> = Effect.Effect<A, BranchUnread>

// The commits a round reads: from one, up to another.
export interface CommitRange {
  readonly from: string
  readonly to: string
}

export class ReviewedBranch extends Context.Service<
  ReviewedBranch,
  {
    // The branch checked out, null when HEAD is detached; fails before its first commit.
    readonly name: Asked<string | null>
    // The same, a branch with no commit yet included.
    readonly checkedOut: Asked<string | null>
    // The commit checked out, short, and its subject.
    readonly head: Asked<string>
    readonly subject: Asked<string>
    // What the working tree holds that no commit does; '' when nothing.
    readonly uncommitted: Asked<string>
    // The ref the branch is compared with, the one given or the project's base, and the line that
    // says which, null when it was given.
    readonly comparedWith: (given: string | undefined) => Asked<{ ref: string; said: string | null }>
    // The commit the branch left `ref` at, short.
    readonly forkedFrom: (ref: string) => Asked<string>
    // Whether `commit` is in the history of `of`; false for one that is gone.
    readonly holds: (commit: string, of: string) => Asked<boolean>
    // The files a range changes, its diff, and the lines it writes; what is vendored, by the
    // attributes of `base`, is left out.
    readonly files: (range: CommitRange, base: string) => Asked<string[]>
    readonly diff: (range: CommitRange, base: string) => Asked<string>
    readonly written: (range: CommitRange, base: string) => Asked<string>
    // Whether a branch, at `head` when it is gone, is in the base; null when that cannot be told,
    // never a guess. `why` says it.
    readonly merged: (branch: string, head: string | null) => Asked<{ merged: boolean | null; why: string }>
    // The branches the clone knows.
    readonly refs: Asked<BranchRefs>
    // The top of the working tree, and the directory that holds the worktree's lock.
    readonly root: Asked<string>
    readonly lockDir: Asked<string>
  }
>()('@lntt/lntt/review/ReviewedBranch') {}
