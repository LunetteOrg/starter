// `lntt ci candidate`: the automation of the candidate, run by the candidate workflow on its
// events, or from a terminal with --pr and --follow; docs/process/delivery.md has the flow and the
// reasons, ./steps/ each step, ./candidate-guard.ts the check of --guard.
//
// - `opened` / `ready_for_review` on a pull request into the base: unless it is a
//   candidate, a hotfix (branch prefix or label from delivery.candidate.hotfix) or a bot's, it
//   moves onto the open candidate, created when there is none (./steps/retarget.ts).
// - `closed` and merged into a candidate: the two lists of the candidate's body are rebuilt, and
//   the issues told and moved on the board (./steps/record.ts).
// - `closed` and merged, the candidate itself: its issues close, the pull requests still open on it
//   (GitHub moves them onto the base when it deletes the branch) go onto the next candidate, and the
//   issues that waited on what closed are checked (`candidateMerged`).
// - every run, and alone on a push to the base (`handlePush`): the pull requests left stranded are
//   swept onto the open candidate, and the candidate follows the base.
//
// The board follows: an open issue a pull request closes moves to `In release` when the
// pull request is squashed into a candidate, and its status becomes `Done` when the
// candidate merges. A Project without that status, a token without the Projects
// permission, an issue on no Project: a notice and no move, never an error and never an
// option created (adding one through the API resets every item's status).
//
// Closing keywords in a pull request body link an issue only when the pull request
// targets the default branch and a person wrote them: those written into the
// candidate's body by the automation link nothing, so the merge closes them here.
//
// It asks only for ports: Trigger (what started the run), CandidateRepository, CandidateBoard,
// ReadyBoard, History, ProjectConfig and Effect's Console.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import type { ReadyBoard } from '../../board/ports/ready-board.ts'
import { ProjectConfig } from '../../config/ports/project-config.ts'
import { workflowLine } from '../domain/automation-line.ts'
import { type HandledPullRequest, isCandidateMerge, pullRequestNumber } from '../domain/candidate.ts'
import { candidateConfigOf } from '../domain/candidate-config.ts'
import type { CandidateBoard } from '../ports/candidate-board.ts'
import { CandidateRepository } from '../ports/candidate-repository.ts'
import { Trigger, TriggerMissing } from '../ports/trigger.ts'
import { guard } from './candidate-guard.ts'
import { carryOver } from './steps/carry-over.ts'
import { closeCandidateIssues } from './steps/close-issues.ts'
import { together } from './steps/failures.ts'
import { follow } from './steps/follow.ts'
import { readyAfterMerge } from './steps/ready-after-merge.ts'
import { record } from './steps/record.ts'
import { retarget } from './steps/retarget.ts'
import type { CandidateRun } from './steps/run.ts'
import { sweep } from './steps/sweep.ts'

// What `lntt ci candidate` was asked: the pull request and what replaces what was read of it.
export interface CandidateAsked {
  readonly pr?: string
  readonly event?: string
  readonly headRef?: string
  readonly labels?: string
  readonly merged: boolean
  readonly follow: boolean
  readonly guard: boolean
}

// The follow step inside a pull request's run: a failure is a warning, so the event is
// still handled.
const followOrWarn = (run: CandidateRun) =>
  follow(run).pipe(
    Effect.asVoid,
    Effect.catch((error) =>
      Console.log(
        `::warning title=Candidate not updated::following ${run.config.base} failed (${workflowLine(error.message)}); the next run tries again`,
      ),
    ),
  )

// The candidate is merged: its issues close, the pull requests it left behind move, and
// the issues that waited on the closed ones are checked. One failing does not stop the
// others; the run fails after all of them.
export const candidateMerged = (run: CandidateRun, pr: HandledPullRequest) =>
  together<CandidateRepository | CandidateBoard | ReadyBoard>([
    closeCandidateIssues(run, pr),
    carryOver(run, pr),
    readyAfterMerge(run, pr),
  ])

// What the event asks for; first, the sweep of pull requests a dropped event left behind and the
// candidate following the base. Both run on every event: the concurrency group drops a pending run
// when a newer one arrives, and the newer one catches up.
export const handle = Effect.fnUntraced(function* (run: CandidateRun, action: string, pr: HandledPullRequest) {
  yield* sweep(run)
  yield* followOrWarn(run)
  if (action === 'opened' || action === 'ready_for_review') yield* retarget(run, pr)
  else if (action === 'closed' && isCandidateMerge(run.config, pr)) yield* candidateMerged(run, pr)
  else if (action === 'closed') yield* record(run, pr)
  else yield* Console.log(`candidate: event ${action}, nothing to do.`)
})

// A push to the base, or `--follow` from a terminal: the sweep, then the candidate
// following the base. An error escapes on purpose: following is the whole job of
// this run, so a failure turns it red (inside a pull request's run it is a warning).
export const handlePush = Effect.fnUntraced(function* (run: CandidateRun) {
  yield* sweep(run)
  return yield* follow(run)
})

// Whether what was asked holds: only the guard can say no.
export const candidate = Effect.fnUntraced(function* (asked: CandidateAsked) {
  const config = candidateConfigOf(yield* Effect.flatMap(ProjectConfig, (project) => project.data))
  if (!config) {
    yield* Console.log('::notice::no delivery.candidate in .agents/config: the candidate automation does nothing')
    return true
  }
  if (asked.guard) return yield* guard(config, asked.pr)
  const repository = yield* CandidateRepository
  const repo = yield* repository.repository
  // `--pr` from a terminal handles its pull request only: it gets no clone, so it does not follow.
  const run: CandidateRun = { repo, config, clone: asked.pr === undefined }
  if (asked.follow) {
    yield* handlePush(run)
    return true
  }
  let action: string
  let pr: HandledPullRequest
  if (asked.pr !== undefined) {
    pr = yield* repository.pullRequest({ repo, number: yield* Effect.fromResult(pullRequestNumber(asked.pr)) })
    action = asked.event ?? (pr.merged ? 'closed' : 'opened')
  } else {
    const event = yield* Effect.flatMap(Trigger, (trigger) => trigger.event)
    if (event === null)
      return yield* new TriggerMissing({ message: 'without --pr or --follow, GITHUB_EVENT_PATH must name the event' })
    // A push to the base: the candidate follows it. Any other event has nothing to do.
    if (event.kind === 'other') {
      if (event.ref === `refs/heads/${config.base}`) yield* handlePush(run)
      else yield* Console.log(`candidate: event ${event.name}, nothing to do.`)
      return true
    }
    action = event.action
    pr = event.pr
  }
  yield* handle(run, action, {
    ...pr,
    ...(asked.headRef === undefined ? {} : { headRef: asked.headRef }),
    ...(asked.labels === undefined ? {} : { labels: asked.labels.split(',').filter((label) => label !== '') }),
    ...(asked.merged ? { merged: true } : {}),
  })
  return true
})
