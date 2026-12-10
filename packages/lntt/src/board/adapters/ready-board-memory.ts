// ReadyBoardMemory: the Ready check's board (../ports/ready-board.ts) in memory, for a spec: who
// waits on an issue and each waiting issue as given, the moves applied and recorded. `null` is a run
// that cannot write to the board.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { IssueOnBoard, WaitingOnIssue } from '../domain/ready.ts'
import { ReadyBoard, ReadyBoardFailed, ReadyBoardRefused } from '../ports/ready-board.ts'

export function ReadyBoardMemory(
  start: {
    waiting?: Record<number, WaitingOnIssue>
    issues?: Record<number, IssueOnBoard>
    // Why the board takes no move.
    refused?: string
  } | null = {},
) {
  const moved: string[] = []
  // What is not given cannot be read.
  const known = <A>(found: A | undefined, number: number) =>
    found === undefined
      ? Effect.fail(new ReadyBoardFailed({ message: `#${number} cannot be read` }))
      : Effect.succeed(found)
  const layer = Layer.succeed(ReadyBoard)(
    ReadyBoard.of({
      reachable: start !== null,
      waitingOn: (_, number) => known(start?.waiting?.[number], number),
      issue: (rules, _, number) =>
        Effect.map(known(start?.issues?.[number], number), (issue) =>
          issue.target !== null && moved.includes(issue.target.item) ? { ...issue, status: rules.status.ready } : issue,
        ),
      moveToReady: (target) =>
        Effect.suspend(() => {
          if (start?.refused !== undefined) return Effect.fail(new ReadyBoardRefused({ message: start.refused }))
          moved.push(target.item)
          return Effect.void
        }),
    }),
  )
  return { moved, layer }
}
