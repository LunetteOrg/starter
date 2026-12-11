// ReadyBoard: what the Ready check run on a candidate's merge needs from the place a board lives,
// one issue at a time, in the board's terms (docs/adr/lntt-architecture.md#ports-in-the-domains-terms):
// who waits on a closed issue, where a waiting one is, its move to the ready status. `lntt board
// ready` checks every issue at the first status through BoardStore (./board-store.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { IssueOnBoard, ReadyRules, ReadyTarget, WaitingOnIssue } from '../domain/ready.ts'

// An issue or the board could not be read or written.
export class ReadyBoardFailed extends Data.TaggedError('ReadyBoardFailed')<{ message: string }> {}

// The board takes no move of this issue: the token may not write there, or the Project does not
// have what the configuration names. A person sets that right, so the caller says it and goes on.
export class ReadyBoardRefused extends Data.TaggedError('ReadyBoardRefused')<{ message: string }> {}

export class ReadyBoard extends Context.Service<
  ReadyBoard,
  {
    // Whether this run can write to the board: without it, there is no check.
    readonly reachable: boolean
    // Who waits on issue `number` of `repo`.
    readonly waitingOn: (repo: string, number: number) => Effect.Effect<WaitingOnIssue, ReadyBoardFailed>
    // Issue `number` of `repo`: its verdict, its status and where a move writes.
    readonly issue: (
      rules: ReadyRules,
      repo: string,
      number: number,
    ) => Effect.Effect<IssueOnBoard, ReadyBoardFailed | ReadyBoardRefused>
    // One issue moved to the ready status.
    readonly moveToReady: (target: ReadyTarget) => Effect.Effect<void, ReadyBoardFailed | ReadyBoardRefused>
  }
>()('@lntt/lntt/board/ReadyBoard') {}
