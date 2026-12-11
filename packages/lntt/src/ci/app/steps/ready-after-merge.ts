// The Ready check on the candidate's merge: the issues that waited on what it closed move to Ready
// when they meet the criteria (src/board/domain/ready.ts), and the candidate's pull request says
// what moved and what is missing for the rest.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { sameName } from '../../../board/domain/names.ts'
import { holdsLine } from '../../../board/domain/ready.ts'
import { ReadyBoard } from '../../../board/ports/ready-board.ts'
import { numberList } from '../../domain/automation-line.ts'
import type { HandledPullRequest } from '../../domain/candidate.ts'
import { candidateClosingReferences } from '../../domain/candidate-body.ts'
import { closingReferences, issueNumber } from '../../domain/closing-references.ts'
import { type ReadyReport, readyComment, readyMarker } from '../../domain/ready-report.ts'
import { CandidateRepository } from '../../ports/candidate-repository.ts'
import { commentOnce } from './comment-once.ts'
import { eachIssue, failIfAny } from './failures.ts'
import { namedIssues } from './named-issues.ts'
import type { CandidateRun } from './run.ts'

// Which pull request closed which issue: those merged into the candidate; an issue none
// of them names is the candidate's own. The list is only evidence: when it cannot be
// read, every issue is the candidate's own and the moves go on.
const closers = Effect.fnUntraced(function* ({ repo }: CandidateRun, pr: HandledPullRequest) {
  const repository = yield* CandidateRepository
  const merged = yield* repository
    .bodiesMergedInto({ repo, base: pr.headRef })
    .pipe(
      Effect.catch((error) =>
        Effect.as(
          Console.log(
            `::notice title=Ready check evidence::the pull requests merged into ${pr.headRef} could not be read, the comment names #${pr.number}: ${error.message.split('\n')[0]}`,
          ),
          [],
        ),
      ),
    )
  return (issue: number) =>
    merged.find((m) => closingReferences(m.body).some((ref) => issueNumber(ref, repo) === issue))?.number ?? pr.number
})

// An issue already at Ready is listed there, and one further along is someone's already and is left
// alone. The board's refusals (the Projects token's, a Project without the statuses) are notices, as
// for every board move here.
export const readyAfterMerge = Effect.fnUntraced(function* (run: CandidateRun, pr: HandledPullRequest) {
  const { repo, config } = run
  const rules = config.ready
  if (!rules?.blockedBy) return null
  const board = yield* ReadyBoard
  const notice = (message: string) => Console.log(`::notice title=Board not moved::${message}`)
  if (!board.reachable) {
    yield* notice(
      'no token with the Projects permission: the Ready check of this merge did not run (docs/process/delivery.md)',
    )
    return null
  }
  const waiting = new Map<number, number[]>()
  const failures = yield* eachIssue(
    yield* namedIssues(run, candidateClosingReferences(pr.body)),
    Effect.fnUntraced(function* (number) {
      const { closed, blocked, more } = yield* board.waitingOn(repo, number)
      if (!closed) return
      if (more)
        yield* Console.log(
          `::notice title=Ready check partial::#${number} blocks more issues than one read holds: lntt board ready lists the rest.`,
        )
      for (const issue of blocked) waiting.set(issue, [...(waiting.get(issue) ?? []), number])
    }),
  )
  const report: ReadyReport = { moved: [], already: [], left: [] }
  if (waiting.size > 0) {
    const closer = yield* closers(run, pr)
    const check = Effect.fnUntraced(function* (number: number) {
      const evidence = (waiting.get(number) ?? []).map((b) => `#${b} closed by #${closer(b)}`).join(', ')
      const { verdict, status, target } = yield* board.issue(rules, repo, number)
      if (!target) {
        yield* Console.log(`candidate: #${number} is not on the board, the Ready check leaves it.`)
      } else if (sameName(status ?? '', rules.status.ready)) {
        report.already.push({ number, evidence })
      } else if (!sameName(status ?? '', rules.status.initial)) {
        yield* Console.log(`candidate: #${number} is at ${status ?? 'no status'}, the Ready check leaves it.`)
      } else if (verdict.kind === 'eligible') {
        yield* board.moveToReady(target)
        report.moved.push({ number, evidence })
      } else if (verdict.kind === 'holds') {
        report.left.push({ number, evidence, why: holdsLine(verdict.open) })
      } else {
        report.left.push({ number, evidence, why: `missing ${verdict.missing.join(', ')}` })
      }
    })
    failures.push(
      ...(yield* eachIssue(
        [...waiting.keys()].sort((a, b) => a - b),
        (number) =>
          check(number).pipe(
            Effect.catchTag('ReadyBoardRefused', ({ message }) =>
              notice(`#${number} is not moved to "${rules.status.ready}": ${message.split('\n')[0]}`),
            ),
          ),
      )),
    )
  }
  yield* Console.log(
    `candidate: Ready check: moved ${numberList(report.moved.map((i) => i.number))}; left ${numberList(report.left.map((i) => i.number))}.`,
  )
  if (report.moved.length + report.already.length + report.left.length > 0) {
    yield* commentOnce(run, pr.number, readyMarker(pr.headRef), readyComment(rules, pr.headRef, report))
  }
  yield* failIfAny(failures, `issues the Ready check could not read or move`)
  return report
})
