// The rules of the candidate: the pull request (`<prefix><N>` → base) that gathers the pull requests
// into the base and brings them there together. What its branch is called, which pull request moves
// onto it or stays on the base, which the guard refuses, what its merge closes and leaves behind.
// docs/process/delivery.md has the flow, ../app/candidate.ts what each event asks for.
//
// Adapted from DiscenTech/pelion `scripts/ci/release-candidate.mjs`; the branch
// prefix, base and hotfix markers come from the configuration.

import * as Data from 'effect/Data'
import * as Result from 'effect/Result'
import { candidateNumber as numberOf } from '../../branch/domain/base.ts'
import { matchAutomated } from '../../sync/domain/automated.ts'
import type { CandidateConfig } from './candidate-config.ts'

// The pull request an event is about.
export interface HandledPullRequest {
  number: number
  title: string
  body: string
  baseRef: string
  headRef: string
  labels: string[]
  merged: boolean
  // The login of who opened it, when the source has it.
  author?: string
  // Its head is in another repository (a fork), when the source says so.
  fromFork?: boolean
}

// An open pull request, with its last change of base.
export interface OpenPullRequest {
  number: number
  baseRef: string
  headRef: string
  author?: string
  labels: string[]
  lastBaseChange: { from: string; to: string } | null
}

// An open candidate's pull request.
export interface OpenCandidate {
  number: number
  headRefName: string
  // The candidate's head when it was read.
  headRefOid?: string
  body?: string
  // Created by this run: it has no comment yet.
  created?: boolean
}

// `candidate/` → `candidate`: the word titles and messages use.
export function candidateName(config: CandidateConfig): string {
  return config.prefix.replace(/[/\-_.]+$/, '') || config.prefix
}

// An issue a pull request names: its state, and whether the number is a pull request's.
export interface CandidateIssue {
  number: number
  state: string
  isPr: boolean
}

// A --pr that is no number of a pull request: a usage error.
export class NotPullRequestNumber extends Data.TaggedError('NotPullRequestNumber')<{ message: string }> {}

// `--pr`, as given: the number of a pull request.
export const pullRequestNumber = (pr: string): Result.Result<number, NotPullRequestNumber> =>
  /^[1-9]\d*$/.test(pr)
    ? Result.succeed(Number(pr))
    : Result.fail(new NotPullRequestNumber({ message: `--pr takes a number, not ${pr}` }))

// The candidate number of a branch name, or null.
export function candidateNumber(config: CandidateConfig, name: string | undefined): number | null {
  return numberOf(config.prefix, name)
}

// The highest candidate number among `names`, plus one.
export function nextCandidateNumber(config: CandidateConfig, names: string[]): number {
  let highest = 0
  for (const name of names) {
    const n = candidateNumber(config, name)
    if (n !== null && n > highest) highest = n
  }
  return highest + 1
}

export function isHotfix(config: CandidateConfig, { headRef, labels = [] }: { headRef?: string; labels?: string[] }) {
  return (
    (headRef ?? '').startsWith(config.hotfix.prefix) ||
    labels.some((label) => label.toLowerCase() === config.hotfix.label.toLowerCase())
  )
}

// Whether a pull request just opened or marked ready moves onto the candidate.
export function retargetDecision(
  config: CandidateConfig,
  {
    baseRef,
    headRef,
    labels = [],
    author,
  }: { baseRef: string; headRef: string; labels?: string[]; author?: string | undefined },
): { move: boolean; reason: string } {
  if (baseRef !== config.base) return { move: false, reason: `it targets ${baseRef}, not ${config.base}` }
  if (headRef.startsWith(config.prefix)) return { move: false, reason: `${headRef} is a candidate` }
  if (isHotfix(config, { headRef, labels })) return { move: false, reason: `a hotfix stays on ${config.base}` }
  if (matchAutomated(config.automated, { author, headRef }))
    return { move: false, reason: `a pull request of ${author} (delivery.automated) stays on ${config.base}` }
  return { move: true, reason: `it targets ${config.base}` }
}

// The guard on pull requests into the base (`lntt ci candidate --guard`, the
// `candidate guard` check): a pull request into the base is the candidate, a hotfix or
// a bot's (delivery.automated), or the automation did not move it (an event GitHub dropped, a fork) and
// the check fails with the remedy. Required by the base's ruleset, a check that never
// reports blocks the merge too, so the guard holds when Actions drops every event.
// A branch name counts only from this repository, where pushing one takes write
// access: a fork can name its branch `candidate/1`, `hotfix/x` or a bot's. The hotfix label
// counts from anywhere: only a person with triage access puts it on. A head whose
// repository the source does not give counts as a fork.
export function guardDecision(
  config: CandidateConfig,
  pr: { number: number; baseRef: string; headRef: string; labels?: string[]; author?: string; fromFork?: boolean },
): { pass: boolean; reason: string } {
  if (pr.baseRef !== config.base) return { pass: true, reason: `it targets ${pr.baseRef}, not ${config.base}` }
  const own = pr.fromFork === false
  if (own && pr.headRef.startsWith(config.prefix)) return { pass: true, reason: `${pr.headRef} is the candidate` }
  if (isHotfix(config, { headRef: own ? pr.headRef : '', labels: pr.labels ?? [] }))
    return { pass: true, reason: `a hotfix stays on ${config.base}` }
  if (own && matchAutomated(config.automated, pr))
    return { pass: true, reason: `a pull request of ${pr.author} (delivery.automated) stays on ${config.base}` }
  return {
    pass: false,
    reason:
      `#${pr.number} targets ${config.base} and is neither the candidate nor a hotfix: the candidate automation did not move it ` +
      `(an event GitHub dropped, a fork). Move it with \`pnpm exec lntt ci candidate --pr ${pr.number}\`, ` +
      `or keep it on ${config.base} as a hotfix with the \`${config.hotfix.label}\` label. docs/process/delivery.md.`,
  }
}

// A candidate branch with no pull request, open or closed, newer than every
// candidate pull request: a creation that stopped between the branch and its pull
// request. The next candidate picks it up instead of skipping a number.
export function orphanCandidate(
  config: CandidateConfig,
  { branches, prHeads }: { branches: string[]; prHeads: string[] },
): string | null {
  const newestPr = Math.max(0, ...prHeads.map((name) => candidateNumber(config, name) ?? 0))
  const orphans = branches
    .filter((name) => (candidateNumber(config, name) ?? 0) > newestPr && !prHeads.includes(name))
    .sort((a, b) => (candidateNumber(config, b) ?? 0) - (candidateNumber(config, a) ?? 0))
  return orphans[0] ?? null
}

// The merged candidate pull request: `<prefix><N>` → base.
export function isCandidateMerge(
  config: CandidateConfig,
  pr: Pick<HandledPullRequest, 'merged' | 'baseRef' | 'headRef'>,
) {
  return pr.merged && pr.baseRef === config.base && candidateNumber(config, pr.headRef) !== null
}

// The open pull requests a merged candidate leaves behind: those still on it, and
// those on the base whose last base change came from it (GitHub's own move when it
// deletes the merged branch). Hotfixes, candidates and the bots' (delivery.automated) stay.
export function carryOverDecision(
  config: CandidateConfig,
  { candidateBranch, openPrs }: { candidateBranch: string; openPrs: OpenPullRequest[] },
): { move: number[] } {
  const move = openPrs
    .filter((pr) => {
      const leftBehind =
        pr.baseRef === candidateBranch || (pr.baseRef === config.base && pr.lastBaseChange?.from === candidateBranch)
      return leftBehind && retargetDecision(config, { ...pr, baseRef: config.base }).move
    })
    .map((pr) => pr.number)
    .sort((a, b) => a - b)
  return { move }
}

// Open pull requests stranded on a candidate that is no longer open: still based on
// it, or moved onto the base by GitHub when it was deleted. A dropped event (the
// concurrency group keeps one pending run) or a candidate closed without merging
// leaves them there; every run sweeps them onto the open candidate.
export function sweepDecision(
  config: CandidateConfig,
  { openPrs, openCandidates }: { openPrs: OpenPullRequest[]; openCandidates: string[] },
): { move: number[] } {
  const stranded = (branch: string | undefined) =>
    branch !== undefined && candidateNumber(config, branch) !== null && !openCandidates.includes(branch)
  const move = openPrs
    .filter(
      (pr) =>
        (stranded(pr.baseRef) || (pr.baseRef === config.base && stranded(pr.lastBaseChange?.from))) &&
        retargetDecision(config, { ...pr, baseRef: config.base }).move,
    )
    .map((pr) => pr.number)
    .sort((a, b) => a - b)
  return { move }
}

// What the candidate's merge does to the issues of its body: open ones close, closed
// ones and pull requests stay.
export function closeDecision(issues: CandidateIssue[]) {
  const decision = { close: [] as number[], alreadyClosed: [] as number[], notIssues: [] as number[] }
  for (const issue of issues) {
    if (issue.isPr) decision.notIssues.push(issue.number)
    else if (issue.state.toLowerCase() === 'closed') decision.alreadyClosed.push(issue.number)
    else decision.close.push(issue.number)
  }
  return decision
}

// The client for the board: the Projects token when the workflow has one, none inside
// a workflow without it (the board is left as it is, with a notice), the operator's own
// client in a terminal.
export function pickBoard<T>(token: string | undefined, inWorkflow: boolean, own: T, withToken: (t: string) => T) {
  if (token) return withToken(token)
  return inWorkflow ? undefined : own
}
