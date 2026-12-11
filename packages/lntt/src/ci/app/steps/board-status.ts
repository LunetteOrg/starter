// The board follows the candidate: issues moved to a status on every board they are on that has it.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { numberList } from '../../domain/automation-line.ts'
import { optionNamed } from '../../domain/board-entry.ts'
import { CandidateBoard } from '../../ports/candidate-board.ts'
import { eachIssue, failIfAny } from './failures.ts'
import type { CandidateRun } from './run.ts'

const notice = (message: string) => Console.log(`::notice title=Board not moved::${message}`)

// An issue with no project that can take the status is told in a `::notice` and returned in
// `skipped`; one already at the status everywhere is in neither list; one moved on some
// projects and refused on a later one is in `moved`, with a notice for the refusal, and
// its remaining projects are not tried. Only a failure that is not a refusal of the
// token fails, after the other issues are done.
export const setBoardStatus = Effect.fnUntraced(function* ({ repo }: CandidateRun, issues: number[], status: string) {
  const moved: number[] = []
  const skipped: number[] = []
  const board = yield* CandidateBoard
  if (issues.length === 0) return { moved, skipped }
  if (!board.reachable) {
    yield* notice(
      `no token with the Projects permission: ${numberList(issues)} stay on their status instead of "${status}" (docs/process/delivery.md)`,
    )
    return { moved, skipped: [...issues] }
  }
  const moveOne = Effect.fnUntraced(function* (number: number) {
    const entries = yield* board.entries({ repo, number })
    if (entries.length === 0) {
      yield* notice(`#${number} is on no project: nothing to move to "${status}".`)
      skipped.push(number)
      return
    }
    let found = false
    for (const entry of entries) {
      if (!entry.field) {
        yield* notice(`project "${entry.title}" has no Status field: #${number} is not moved to "${status}".`)
        continue
      }
      const option = optionNamed(entry, status)
      if (!option) {
        yield* notice(
          `"${status}" is not an option of the Status field of project "${entry.title}" (${entry.options.map((o) => o.name).join(', ')}): #${number} is not moved. Check delivery.candidate.status, or add it from the project's web UI (field menu, edit), never with updateProjectV2Field, which resets every item's status (the github-board skill, references/github-project.md, "Changing a field's options").`,
        )
        continue
      }
      found = true
      if (entry.current === option.id) continue
      yield* board.move({ project: entry.project, item: entry.item, field: entry.field, option: option.id })
      if (!moved.includes(number)) moved.push(number)
    }
    if (!found) skipped.push(number)
  })
  const failures = yield* eachIssue(issues, (number) =>
    moveOne(number).pipe(
      Effect.catchTag('CandidateBoardRefused', ({ message }) =>
        Effect.andThen(
          notice(
            `the token lacks the Projects permission on a project of #${number}, which is not moved to "${status}" there: ${message.split('\n')[0]}`,
          ),
          Effect.sync(() => {
            // A project written before the refusal stays moved: the issue is in `moved` and
            // is not skipped.
            if (!moved.includes(number) && !skipped.includes(number)) skipped.push(number)
          }),
        ),
      ),
    ),
  )
  yield* Console.log(`candidate: board "${status}": moved ${numberList(moved)}; skipped ${numberList(skipped)}.`)
  yield* failIfAny(failures, `issues not moved to "${status}"`)
  return { moved, skipped }
})
