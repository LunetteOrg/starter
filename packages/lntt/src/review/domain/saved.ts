// What the ledger keeps of a branch, read back from its text: the state as a round, status and cost
// each need it, and the closed findings. A state that cannot be read is never taken for none.

import * as Data from 'effect/Data'
import * as Result from 'effect/Result'
import type { ClosedFinding, ClosedLedger } from './ledger.ts'
import type { ReviewState } from './state.ts'
import { withDefaults } from './view.ts'

// A text the ledger keeps, and where, as a message names it.
export interface SavedText {
  readonly where: string
  readonly text: string
  // When it was written.
  readonly updated: Date
}

// A saved state that is not the branch's, or not a state (a write cut short, a hand edit).
export class StateUnreadable extends Data.TaggedError('StateUnreadable')<{ message: string }> {}

const unreadable = (where: string) =>
  Result.fail(
    new StateUnreadable({ message: `${where} cannot be read: pnpm exec lntt review status --clear removes it` }),
  )

const json = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// The state a round goes on from: never a round started on a guess. One that is not JSON is refused
// with what the parser says.
export function roundState(saved: SavedText, branch: string): Result.Result<ReviewState, StateUnreadable> {
  let state: ReviewState | null
  try {
    state = JSON.parse(saved.text) as ReviewState | null
  } catch (error) {
    return Result.fail(new StateUnreadable({ message: (error as Error).message }))
  }
  return state?.branch === branch ? Result.succeed(state) : unreadable(saved.where)
}

// The state status shows, its missing fields with their defaults.
export function statusState(saved: SavedText, branch: string): Result.Result<ReviewState, StateUnreadable> {
  const state = json(saved.text) as ReviewState | null
  const result = state?.result as Partial<ReviewState['result']> | undefined
  if (
    state?.branch !== branch ||
    typeof state.round !== 'number' ||
    typeof result !== 'object' ||
    result === null ||
    !Array.isArray(result.findings)
  )
    return unreadable(saved.where)
  return Result.succeed(withDefaults(state))
}

// The state cost reads: it needs the branch's rounds alone; one written before they were kept has none.
export function costState(saved: SavedText, branch: string): Result.Result<ReviewState, StateUnreadable> {
  const state = json(saved.text) as ReviewState | null
  if (state?.branch !== branch || (state.rounds !== undefined && !Array.isArray(state.rounds)))
    return unreadable(saved.where)
  return Result.succeed(state)
}

// The branch's closed findings: [] when the text names another branch, null when it cannot be read
// (a write cut short).
export function closedFindings(text: string, branch: string): ClosedFinding[] | null {
  const ledger = json(text) as Partial<ClosedLedger> | null
  if (ledger === null) return null
  if (ledger.branch !== branch) return []
  return Array.isArray(ledger.closed) ? ledger.closed : null
}
