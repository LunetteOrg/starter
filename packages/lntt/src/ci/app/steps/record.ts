// A pull request squashed into the candidate: the two lists of the candidate's body rebuilt from
// every pull request merged into it, the issues they close told, the board moved.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { numberList } from '../../domain/automation-line.ts'
import { candidateNumber, type HandledPullRequest } from '../../domain/candidate.ts'
import { recordMerges } from '../../domain/candidate-body.ts'
import { closingReferences } from '../../domain/closing-references.ts'
import type { CandidateBoard } from '../../ports/candidate-board.ts'
import { CandidateRepository, type MergedPullRequest } from '../../ports/candidate-repository.ts'
import { announce } from './announce.ts'
import { setBoardStatus } from './board-status.ts'
import { failed, failIfAny, together } from './failures.ts'
import type { CandidateRun } from './run.ts'

export const record = Effect.fnUntraced(function* (run: CandidateRun, pr: HandledPullRequest) {
  const repository = yield* CandidateRepository
  const { repo, config } = run
  if (!pr.merged || candidateNumber(config, pr.baseRef) === null) {
    yield* Console.log(`candidate: #${pr.number} is not a merge into a candidate, nothing to record.`)
    return { recorded: false }
  }
  const [candidate] = yield* repository.pullRequestsFrom({ repo, head: pr.baseRef, base: config.base })
  if (!candidate) {
    return yield* failed(
      `no open pull request from ${pr.baseRef} into ${config.base}: the issues of #${pr.number} (${closingReferences(pr.body).join(', ') || 'none'}) are not recorded.`,
    )
  }
  // Every pull request merged into the candidate, in merge order: a run the
  // concurrency group dropped is caught up by the next one.
  const merged = [...(yield* repository.mergedInto({ repo, base: pr.baseRef }))].sort((a, b) =>
    (a.mergedAt ?? '') < (b.mergedAt ?? '') ? -1 : (a.mergedAt ?? '') > (b.mergedAt ?? '') ? 1 : 0,
  )
  const all: MergedPullRequest[] = merged.some((m) => m.number === pr.number) ? merged : [...merged, pr]
  const body = recordMerges(
    candidate.body,
    all.map((m) => ({ number: m.number, title: m.title ?? '', closes: closingReferences(m.body) })),
  )
  const recorded = body !== candidate.body
  if (recorded) {
    yield* Console.log(
      `candidate: recording in #${candidate.number} the pull requests merged into ${pr.baseRef} (${numberList(all.map((m) => m.number))}).`,
    )
    yield* repository.editBody({ repo, number: candidate.number, body })
  } else {
    yield* Console.log(`candidate: #${pr.number} is already in #${candidate.number}.`)
  }
  // The board moves for the issues announced or not, and a failing comment is reported
  // after it: the next run finds both done.
  const { open, failures } = yield* announce(run, { number: candidate.number, headRefName: pr.baseRef }, all)
  yield* together<CandidateBoard>([
    failIfAny(failures, `issues without the announcement of ${pr.baseRef}`),
    setBoardStatus(run, open, config.status.inRelease),
  ])
  return { recorded }
})
