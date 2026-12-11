// ProvedRuns: what `lntt ci proved` reads to tell whether a push's tree is one a pull request's CI
// has already proved: the commits, the pull requests they came from and the runs on them. It only
// reads. What an answer holds is checked by the use case: a list may hold anything.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { ProvingJob, ProvingPullRequest, ProvingRun } from '../domain/proved.ts'

// The tree is not proved: a check that does not hold, or an answer that did not come.
export class NotProved extends Data.TaggedError('NotProved')<{ message: string }> {}

type Run<A> = Effect.Effect<A, NotProved>

export class ProvedRuns extends Context.Service<
  ProvedRuns,
  {
    // The pull requests commit `sha` belongs to.
    readonly pullRequestsOf: (query: { repo: string; sha: string }) => Run<Array<ProvingPullRequest | null>>
    // The tree of a commit, as answered.
    readonly treeOf: (query: { repo: string; sha: string }) => Run<unknown>
    // Where `head` stands from `base`: ahead, identical, behind, diverged.
    readonly compare: (query: { repo: string; base: string; head: string }) => Run<string>
    // The runs of a workflow file on a commit, and the jobs of a run.
    readonly runsOn: (query: { repo: string; workflow: string; sha: string }) => Run<Array<ProvingRun | null>>
    readonly jobsOf: (query: { repo: string; run: number }) => Run<Array<ProvingJob | null>>
  }
>()('@lntt/lntt/ci/ProvedRuns') {}
