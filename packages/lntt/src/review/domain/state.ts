// What lntt review keeps of a branch between rounds, and what the next round takes from it: the range
// it reads, the rounds it may take, the costs it adds to.

import type { RoundCost } from './cost.ts'
import type { RoundRange, RoundResult } from './round.ts'

// What lntt review keeps between rounds, in the worktree's git directory.
export interface ReviewState {
  branch: string
  round: number
  // The last commit every reviewer read; null when no round has read the branch whole.
  reviewed: string | null
  result: RoundResult
  // Rounds a person allowed on this branch past delivery.review.maxRounds.
  allowed?: number
  // The commit of the last fix the author declared (lntt review reply --fixed) that no round has
  // read: while it is there the branch is not clean.
  unread?: string
  // What each round of the branch cost, in order: one entry per round that read files.
  rounds?: RoundCost[]
}

// The branch's rounds after this one: the list carried while the branch stays the same,
// with the round added when it read files. An empty delta is no round more and adds none.
export function roundCosts(
  state: ReviewState | null,
  branch: string,
  result: Pick<RoundResult, 'head' | 'tokens' | 'cost' | 'noTokens' | 'noUsd'>,
  round: number,
  read: boolean,
): RoundCost[] {
  const before = state?.branch === branch ? (state.rounds ?? []) : []
  if (!read) return before
  const { head, tokens, cost: usd, noTokens, noUsd } = result
  return [...before, { round, head, tokens, usd, noTokens, noUsd }]
}

// The rounds a branch may take: delivery.review.maxRounds, and what a person allowed
// on it with `lntt review allow`.
export function roundLimit(state: ReviewState | null, branch: string, maxRounds: number): number {
  return maxRounds + (state?.branch === branch ? (state.allowed ?? 0) : 0)
}

// The first round reads the branch from where it left the base; a later one only what
// came after the commit the last round read. After a rebase that commit is gone: the
// whole branch again.
export function roundRange(
  state: ReviewState | null,
  branch: string,
  head: string,
  mergeBase: string,
  isAncestor: (commit: string, of: string) => boolean,
): RoundRange {
  if (!state || state.branch !== branch) return { round: 1, from: mergeBase, whole: true, reason: 'first round' }
  if (state.reviewed === null) {
    return {
      round: state.round + 1,
      from: mergeBase,
      whole: true,
      reason: 'no round read the whole branch: the whole branch',
    }
  }
  if (!isAncestor(state.reviewed, head)) {
    return {
      round: state.round + 1,
      from: mergeBase,
      whole: true,
      reason: `${state.reviewed} is no longer in the branch: the whole branch`,
    }
  }
  return { round: state.round + 1, from: state.reviewed, whole: false, reason: `the delta since ${state.reviewed}` }
}
