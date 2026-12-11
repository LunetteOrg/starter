// `lntt review allow`: more rounds for the current branch.

import * as Effect from 'effect/Effect'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { reviewConfig } from '../domain/config.ts'
import type { ReviewOutcome } from '../domain/outcome.ts'
import { Ledger } from '../ports/ledger.ts'
import { RoundProgress } from '../ports/round-progress.ts'
import { branchUnderReview, holdWorktree, ReviewRefused, reported } from './holding.ts'
import { savedState, say } from './saved.ts'

// A person allows the branch more rounds past delivery.review.maxRounds, kept in its
// state: the configuration, and every other branch, stay as they are.
const allowed = Effect.fnUntraced(function* (rounds: number) {
  const progress = yield* RoundProgress
  yield* holdWorktree('lntt review allow')
  const branch = yield* branchUnderReview
  const state = yield* savedState(branch)
  if (!state) return yield* new ReviewRefused({ message: `no round on ${branch} yet: nothing to allow more rounds to` })
  const { maxRounds } = yield* Effect.fromResult(reviewConfig(yield* (yield* ProjectConfig).data))
  state.allowed = (state.allowed ?? 0) + rounds
  yield* (yield* Ledger).saveState(state)
  // The band stops showing the limit: the next round may run.
  yield* progress.start
  yield* progress.emit({ type: 'allow', allowed: state.allowed })
  yield* say(
    `${branch} may take ${maxRounds + state.allowed} rounds: delivery.review.maxRounds (${maxRounds}) and ${state.allowed} allowed`,
  )
  return 'clean' as ReviewOutcome
})

export const allow = (rounds: number) => reported(allowed(rounds), { starts: false })
