// `lntt review status`: what the ledger keeps of the current branch, read and never written, without
// the worktree's lock.

import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { heldBy } from '../../worktree/app/lock.ts'
import type { Holder } from '../../worktree/domain/holder.ts'
import { reviewConfig } from '../domain/config.ts'
import { bodyLines } from '../domain/endings.ts'
import type { ReviewOutcome } from '../domain/outcome.ts'
import { statusState } from '../domain/saved.ts'
import { folded, outcomeOf, statusDocument } from '../domain/status.ts'
import { noRoundLine, stateView, summary } from '../domain/view.ts'
import { Ledger } from '../ports/ledger.ts'
import { ReviewedBranch } from '../ports/reviewed-branch.ts'
import { shownLedger } from './saved.ts'

// What is asked of the state: the summary a person reads, the findings a pull request body lists, or
// the whole document.
export type StatusForm = 'summary' | 'body' | 'document'

// What status answers. With no round on the branch, `noRound` says so, whatever the form.
export interface StatusAnswer {
  readonly outcome: ReviewOutcome
  readonly lines: string[]
  readonly document?: unknown
  readonly noRound?: string
}

// What a refusal or a status line calls the holder: its command, as the lock names it (a lock an
// older lntt wrote names none: a round).
export const holderName = (holder: Holder): string => holder.command ?? 'a round'

export const status = Effect.fnUntraced(function* (form: StatusForm) {
  const ledger = yield* Ledger
  const reviewed = yield* ReviewedBranch
  yield* ledger.ready
  // A lock created an instant ago names no pid yet: not a command running, for the summary as for
  // the JSON.
  const lockDir = yield* reviewed.lockDir
  const branch = yield* reviewed.checkedOut
  const holder = yield* heldBy(lockDir)
  const running = holder?.pid ?? null
  const runningText = holder === null || running === null ? '' : `${holderName(holder)} is running (pid ${running})`
  const saved = branch === null ? null : yield* ledger.state(branch)
  if (branch === null || saved === null) {
    const noRound = noRoundLine(branch ?? 'detached HEAD', runningText)
    return {
      outcome: 'no round',
      lines: [noRound],
      document: { branch, running, state: null },
      noRound,
    } as StatusAnswer
  }
  const state = yield* Effect.fromResult(statusState(saved, branch))
  const { maxRounds } = yield* Effect.fromResult(reviewConfig(yield* (yield* ProjectConfig).data))
  const closed = yield* shownLedger(branch)
  const view = stateView(state, maxRounds, closed)
  const outcome = outcomeOf(view)
  if (form === 'body') return { outcome, lines: bodyLines(state.result, closed) } as StatusAnswer
  if (form === 'summary')
    return { outcome, lines: [...folded(state, view), ...summary(state, view, runningText)] } as StatusAnswer
  const { merged } = yield* reviewed.merged(branch, state.result.head)
  const document = statusDocument(state, view, { running, updated: saved.updated.toISOString(), merged, maxRounds })
  return { outcome, lines: [], document } as StatusAnswer
})
