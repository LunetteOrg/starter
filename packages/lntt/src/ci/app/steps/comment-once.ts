// A comment on a pull request that a rerun does not write twice.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import type { CandidateRun } from './run.ts'

// Writes `body` on `number` unless a comment there already carries `marker`.
export const commentOnce = Effect.fnUntraced(function* (
  { repo }: CandidateRun,
  number: number,
  marker: string,
  body: string,
) {
  const repository = yield* CandidateRepository
  if ((yield* repository.pullRequestComments({ repo, number })).some((text) => text.includes(marker))) {
    yield* Console.log(`candidate: #${number} already has this comment.`)
    return
  }
  yield* repository.commentPullRequest({ repo, number, body })
})
