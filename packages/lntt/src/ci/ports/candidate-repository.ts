// CandidateRepository: what the candidate automation reads and writes of the place the pull
// requests live, in the candidate's terms (docs/adr/lntt-architecture.md#ports-in-the-domains-terms).
// A dry run says each write instead of making it; what a write gives back is then a placeholder.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { CandidateIssue, HandledPullRequest, OpenCandidate, OpenPullRequest } from '../domain/candidate.ts'

// A step of the automation failed: a call refused, an answer that is not what was asked for, or
// what the steps of a run that went on past each other left undone.
export class CandidateFailed extends Data.TaggedError('CandidateFailed')<{ message: string }> {}

// A pull request merged into a candidate; `body` alone when only what it closes is read.
export interface MergedPullRequest {
  number: number
  title?: string
  body: string | null
  mergedAt?: string
}

// Where a branch is: what a new branch starts from.
export interface BranchTip {
  sha: string
  tree: string
}

// A pull request's number: a candidate a dry run created has none yet.
export type PullRequestNumber = number | '<new>'

type Run<A> = Effect.Effect<A, CandidateFailed>

export class CandidateRepository extends Context.Service<
  CandidateRepository,
  {
    // owner/name of the repository the run is about.
    readonly repository: Run<string>

    // The open pull requests into `base` from a branch under `prefix`.
    readonly candidates: (query: { repo: string; base: string; prefix: string }) => Run<OpenCandidate[]>
    // The branches under `prefix`, and the branches any pull request, open or closed, came from.
    readonly branchesUnder: (query: { repo: string; prefix: string }) => Run<string[]>
    readonly headsUnder: (query: { repo: string; prefix: string }) => Run<string[]>
    readonly tipOf: (query: { repo: string; branch: string }) => Run<BranchTip>
    // Every open pull request, with its last change of base.
    readonly openPullRequests: (query: { repo: string }) => Run<OpenPullRequest[]>
    readonly pullRequest: (query: { repo: string; number: number }) => Run<HandledPullRequest>
    // The open pull requests from `head` into `base`.
    readonly pullRequestsFrom: (query: {
      repo: string
      head: string
      base: string
    }) => Run<Array<{ number: number; body: string }>>
    // The pull requests merged into `base`, whole or only their bodies.
    readonly mergedInto: (query: { repo: string; base: string }) => Run<MergedPullRequest[]>
    readonly bodiesMergedInto: (query: { repo: string; base: string }) => Run<MergedPullRequest[]>
    // How many commits of `base` `head` lacks, and the commit `base` is at.
    readonly behind: (query: { repo: string; base: string; head: string }) => Run<{ behindBy: number; base: string }>
    readonly issue: (query: { repo: string; number: number }) => Run<CandidateIssue>
    // The texts of the comments of an issue, and of a pull request, in order.
    readonly issueComments: (query: { repo: string; number: number }) => Run<string[]>
    readonly pullRequestComments: (query: { repo: string; number: number }) => Run<string[]>

    // A branch at `from` plus one empty commit: a pull request needs a difference.
    readonly createBranch: (branch: { repo: string; name: string; from: BranchTip; message: string }) => Run<void>
    // A draft pull request: its number, 0 in a dry run.
    readonly createPullRequest: (pr: {
      repo: string
      base: string
      head: string
      title: string
      body: string
    }) => Run<number>
    readonly retarget: (pr: { repo: string; number: number; base: string }) => Run<void>
    readonly editBody: (pr: { repo: string; number: number; body: string }) => Run<void>
    readonly commentPullRequest: (comment: { repo: string; number: PullRequestNumber; body: string }) => Run<void>
    readonly commentIssue: (comment: { repo: string; number: number; body: string }) => Run<void>
    // Closes an issue as completed.
    readonly closeIssue: (issue: { repo: string; number: number }) => Run<void>
  }
>()('@lntt/lntt/ci/CandidateRepository') {}
