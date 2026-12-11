// The open issues that pull requests close, told that the candidate's merge will close them.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { numberList } from '../../domain/automation-line.ts'
import type { OpenCandidate } from '../../domain/candidate.ts'
import { announceComment, isAnnounced } from '../../domain/candidate-comments.ts'
import { closingReferences } from '../../domain/closing-references.ts'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import { eachIssue } from './failures.ts'
import { namedIssues } from './named-issues.ts'
import type { CandidateRun } from './run.ts'

// Once per issue and candidate: a comment carrying the candidate's marker is not written again.
// The issues told now, every open one, and the failures, which the caller reports.
export const announce = Effect.fnUntraced(function* (
  run: CandidateRun,
  candidate: OpenCandidate,
  prs: ReadonlyArray<{ body: string | null }>,
) {
  const repository = yield* CandidateRepository
  const { repo, config } = run
  const numbers = yield* namedIssues(
    run,
    prs.flatMap((pr) => closingReferences(pr.body)),
  )
  const announced: number[] = []
  const open: number[] = []
  const failures = yield* eachIssue(
    numbers,
    Effect.fnUntraced(function* (number) {
      const issue = yield* repository.issue({ repo, number })
      if (issue.isPr || issue.state.toLowerCase() === 'closed') return
      open.push(number)
      if (isAnnounced(yield* repository.issueComments({ repo, number }), candidate.headRefName)) return
      yield* repository.commentIssue({
        repo,
        number,
        body: announceComment(config, { candidateBranch: candidate.headRefName, candidatePr: candidate.number }),
      })
      announced.push(number)
    }),
  )
  yield* Console.log(
    `candidate: announcing ${candidate.headRefName} (#${candidate.number}) on ${numberList(announced)}, of ${numberList(numbers)}.`,
  )
  return { announced, open, failures }
})
