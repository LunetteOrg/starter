// CandidateBoard: the boards an issue is on and its move from one status to another, which the
// candidate automation makes when a pull request is squashed and when the candidate merges. The
// Ready check on the same merge is the board area's port (board/ports/ready-board.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { BoardEntry, StatusMove } from '../domain/board-entry.ts'

// The boards of an issue could not be read or written.
export class CandidateBoardFailed extends Data.TaggedError('CandidateBoardFailed')<{ message: string }> {}

// The token may not read or write a board of the issue.
export class CandidateBoardRefused extends Data.TaggedError('CandidateBoardRefused')<{ message: string }> {}

export class CandidateBoard extends Context.Service<
  CandidateBoard,
  {
    // Whether this run has a token for the boards: without one, nothing is moved.
    readonly reachable: boolean
    // The boards issue `number` of `repo` is on, read whole before anything is moved.
    readonly entries: (query: {
      repo: string
      number: number
    }) => Effect.Effect<BoardEntry[], CandidateBoardFailed | CandidateBoardRefused>
    readonly move: (move: StatusMove) => Effect.Effect<void, CandidateBoardFailed | CandidateBoardRefused>
  }
>()('@lntt/lntt/ci/CandidateBoard') {}
