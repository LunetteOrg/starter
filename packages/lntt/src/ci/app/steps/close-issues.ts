// The candidate is merged: the issues of its `Closes` lines still open close as completed, and the
// board moves them to done.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { numberList } from '../../domain/automation-line.ts'
import { type CandidateIssue, closeDecision, type HandledPullRequest } from '../../domain/candidate.ts'
import { candidateClosingReferences } from '../../domain/candidate-body.ts'
import type { CandidateBoard } from '../../ports/candidate-board.ts'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import { setBoardStatus } from './board-status.ts'
import { eachIssue, failIfAny, together } from './failures.ts'
import { namedIssues } from './named-issues.ts'
import type { CandidateRun } from './run.ts'

export const closeCandidateIssues = Effect.fnUntraced(function* (run: CandidateRun, pr: HandledPullRequest) {
  const repository = yield* CandidateRepository
  const { repo, config } = run
  const numbers = yield* namedIssues(run, candidateClosingReferences(pr.body))
  const issues: CandidateIssue[] = []
  const unread = yield* eachIssue(numbers, (number) =>
    Effect.map(repository.issue({ repo, number }), (issue) => void issues.push(issue)),
  )
  const decision = closeDecision(issues)
  yield* Console.log(
    `candidate: ${pr.headRef} merged: closing ${numberList(decision.close)}; already closed ${numberList(decision.alreadyClosed)}.`,
  )
  if (decision.notIssues.length > 0) {
    yield* Console.log(`candidate: ${numberList(decision.notIssues)} are pull requests, not issues: skipping them.`)
  }
  const unclosed = yield* eachIssue(decision.close, (number) => repository.closeIssue({ repo, number }))
  // The issues closed before the merge count too: one closed by hand after reaching
  // `In release` has nothing else to move it to `Done`.
  yield* together<CandidateBoard>([
    failIfAny([...unread, ...unclosed], `issues not closed by the merge of ${pr.headRef}`),
    setBoardStatus(run, [...decision.close, ...decision.alreadyClosed], config.status.done),
  ])
  return decision
})
