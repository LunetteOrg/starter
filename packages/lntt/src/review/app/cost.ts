// `lntt review cost`: what the branch's rounds cost, from its state alone: the line the pull request's
// Review cost takes, and the document with each round and the total.

import * as Effect from 'effect/Effect'
import { reviewCost } from '../domain/cost.ts'
import { costState } from '../domain/saved.ts'
import { costDocument } from '../domain/status.ts'
import { legacyRounds } from '../domain/view.ts'
import { Ledger } from '../ports/ledger.ts'
import { ReviewedBranch } from '../ports/reviewed-branch.ts'

export const cost = Effect.gen(function* () {
  const ledger = yield* Ledger
  yield* ledger.ready
  const branch = yield* (yield* ReviewedBranch).name
  const saved = branch === null ? null : yield* ledger.state(branch)
  const state = branch === null || saved === null ? null : yield* Effect.fromResult(costState(saved, branch))
  const rounds = state?.rounds ?? []
  const total = reviewCost(rounds, legacyRounds(state))
  return { line: total.line, document: costDocument(branch ?? 'HEAD', rounds, total) }
})
