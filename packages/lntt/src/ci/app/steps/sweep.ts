// The pull requests a dropped event, or a candidate closed without merging, left stranded: every
// run moves them onto the open candidate first.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { sweepDecision } from '../../domain/candidate.ts'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import { moveOnto } from './move-onto.ts'
import { createCandidate, ensureRetrospective, openCandidates } from './open-candidate.ts'
import type { CandidateRun } from './run.ts'

export const sweep = Effect.fnUntraced(function* (run: CandidateRun) {
  const repository = yield* CandidateRepository
  const candidates = yield* openCandidates(run)
  const { move } = sweepDecision(run.config, {
    openPrs: yield* repository.openPullRequests({ repo: run.repo }),
    openCandidates: candidates.map((c) => c.headRefName),
  })
  if (move.length === 0) return { move }
  const candidate = candidates[0] ?? (yield* createCandidate(run))
  yield* Console.log(
    `candidate: ${move.map((n) => `#${n}`).join(', ')} stranded on a closed candidate: moving onto ${candidate.headRefName}.`,
  )
  yield* ensureRetrospective(run, candidate)
  for (const number of move) yield* moveOnto(run, number, candidate)
  return { move }
})
