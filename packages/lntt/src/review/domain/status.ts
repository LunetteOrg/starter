// What lntt review status and cost show of a branch: the state folded into counts, and the documents
// --json prints.

import type { ReviewCost, RoundCost } from './cost.ts'
import type { ReviewOutcome } from './outcome.ts'
import type { ReviewState } from './state.ts'
import type { stateView } from './view.ts'

type StateView = ReturnType<typeof stateView>

// "a", "a and b", "a, b and c".
export function listed(words: string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

// Each level of the state as its count, named as its key under `.state`: what is there to ask for
// with --query.
export function folded(state: ReviewState, view: StateView): string[] {
  const { result } = state
  return [
    `findings: ${result.findings.length}`,
    `open: ${view.open.length}`,
    `refuted: ${result.refuted.length}`,
    `repeated: ${result.closed.length}`,
    `closed: ${view.closed.length}`,
    `failed: ${result.failed.length}`,
    `partial: ${result.partial.length}`,
    `skipped: ${result.skipped.length}`,
    `rounds: ${(state.rounds ?? []).length}`,
  ]
}

export const outcomeOf = (view: StateView): ReviewOutcome => (view.clean ? 'clean' : view.atLimit ? 'limit' : 'open')

// The whole state of the branch. `running` is the pid of the command that holds the worktree, `merged`
// whether the branch is in its base, null when that cannot be told.
export function statusDocument(
  state: ReviewState,
  view: StateView,
  {
    running,
    updated,
    merged,
    maxRounds,
  }: { running: number | null; updated: string; merged: boolean | null; maxRounds: number },
) {
  const { result } = state
  return {
    branch: state.branch,
    running,
    state: {
      branch: state.branch,
      // The place holds a branch's own state: it is always the current branch's.
      current: true,
      updated,
      merged,
      round: state.round,
      maxRounds,
      allowed: view.allowed,
      limit: view.limit,
      reviewed: state.reviewed,
      base: result.base,
      head: result.head,
      clean: view.clean,
      atLimit: view.atLimit,
      // The commit of a fix the author declared that no round has read, or null.
      unread: state.unread ?? null,
      blocking: result.blocking,
      scope: result.scope,
      lenses: result.lenses,
      open: view.open,
      replied: view.replied,
      closed: view.closed,
      // Every pre-existing finding of the branch, with how it ended; the open ones are in `open` too.
      preexisting: view.preexisting,
      failed: result.failed,
      partial: result.partial,
      skipped: result.skipped,
      tokens: view.tokens,
      cost: view.cost,
      // The last round whole, and the cost of each round.
      findings: result.findings,
      refuted: result.refuted,
      // Not `closed`, which is the ledger: the fresh findings that repeat an entry of it.
      repeated: result.closed,
      rounds: state.rounds ?? [],
    },
  }
}

// What the branch's rounds cost, each and in total.
export const costDocument = (branch: string, rounds: RoundCost[], total: ReviewCost) => ({
  branch,
  rounds,
  total: {
    rounds: total.rounds,
    tokens: total.tokens,
    usd: total.usd,
    unrecorded: total.unrecorded,
    line: total.line,
  },
})
