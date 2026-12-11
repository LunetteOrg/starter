// A pull request opened, or marked ready, into the base: it moves onto the open candidate, created
// when there is none, unless it is one that stays (../../domain/candidate.ts).

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { type HandledPullRequest, retargetDecision } from '../../domain/candidate.ts'
import { moveOnto } from './move-onto.ts'
import { createCandidate, ensureRetrospective, openCandidate } from './open-candidate.ts'
import type { CandidateRun } from './run.ts'

export const retarget = Effect.fnUntraced(function* (run: CandidateRun, pr: HandledPullRequest) {
  const decision = retargetDecision(run.config, pr)
  yield* Console.log(
    `candidate: #${pr.number} (${pr.headRef} → ${pr.baseRef}): ${decision.move ? 'moving it' : 'it stays'}, ${decision.reason}.`,
  )
  if (!decision.move) return decision
  const candidate = (yield* openCandidate(run)) ?? (yield* createCandidate(run))
  yield* Console.log(`candidate: open candidate ${candidate.headRefName} (#${candidate.number || '<new>'}).`)
  yield* ensureRetrospective(run, candidate)
  yield* moveOnto(run, pr.number, candidate)
  return decision
})
