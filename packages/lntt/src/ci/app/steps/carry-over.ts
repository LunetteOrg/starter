// The pull requests a merged candidate leaves open: they go onto the next candidate, created only
// when there is at least one.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { carryOverDecision, type HandledPullRequest } from '../../domain/candidate.ts'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import { moveOnto } from './move-onto.ts'
import { createCandidate, ensureRetrospective, openCandidate } from './open-candidate.ts'
import type { CandidateRun } from './run.ts'

export const carryOver = Effect.fnUntraced(function* (run: CandidateRun, pr: HandledPullRequest) {
  const repository = yield* CandidateRepository
  const candidateBranch = pr.headRef
  const openPrs = yield* repository.openPullRequests({ repo: run.repo })
  const { move } = carryOverDecision(run.config, { candidateBranch, openPrs })
  if (move.length === 0) {
    yield* Console.log(
      `candidate: ${candidateBranch} merged, no open pull request to move: the next one creates the next candidate.`,
    )
    return { move }
  }
  const candidate = (yield* openCandidate(run)) ?? (yield* createCandidate(run))
  yield* Console.log(
    `candidate: ${candidateBranch} merged, moving ${move.map((n) => `#${n}`).join(', ')} onto ${candidate.headRefName}.`,
  )
  yield* ensureRetrospective(run, candidate)
  for (const number of move) yield* moveOnto(run, number, candidate)
  return { move }
})
