// A pull request moved onto a candidate, with the comment that tells it.

import * as Effect from 'effect/Effect'
import type { OpenCandidate } from '../../domain/candidate.ts'
import { movedComment } from '../../domain/candidate-comments.ts'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import type { CandidateRun } from './run.ts'

export const moveOnto = Effect.fnUntraced(function* (
  { repo, config }: CandidateRun,
  number: number,
  candidate: OpenCandidate,
) {
  const repository = yield* CandidateRepository
  yield* repository.retarget({ repo, number, base: candidate.headRefName })
  yield* repository.commentPullRequest({
    repo,
    number,
    body: movedComment(config, {
      number,
      candidateBranch: candidate.headRefName,
      candidatePr: candidate.number || '<new>',
    }),
  })
})
