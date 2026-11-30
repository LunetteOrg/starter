// BoardStore: what the board's use cases need from the place a board lives, in the board's terms
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms). The use cases (../app/) read the
// board, apply a step of the plan, and move an issue to the ready status; they never learn that
// the board is a GitHub Project. The adapters are ../adapters/github.ts (BoardStoreGitHub, the
// only GraphQL of the board) and ../adapters/memory.ts (BoardStoreMemory, for the specs).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { type BoardRef, type BoardRemoval, type BoardState, type BoardStep, BoardUnread } from '../domain/plan.ts'
import { NotOnBoard, type ProjectIssue, type ReadyRules, type ReadyTarget } from '../domain/ready.ts'

// The board could not be read or written, or is not what the configuration names: an expected
// failure, said by its message. It lives with the port, not in ../domain/, because the domain
// imports no Effect.
export class BoardFailed extends Data.TaggedError('BoardFailed')<{ message: string }> {}

// What `f`, a function of the domain, gives; what it throws as a BoardUnread or a NotOnBoard (a
// board that is not what the configuration names, or not read whole) is a BoardFailed, anything
// else a defect of lntt.
export const planned = <A>(f: () => A): Effect.Effect<A, BoardFailed> =>
  Effect.suspend(() => {
    try {
      return Effect.succeed(f())
    } catch (error) {
      if (error instanceof BoardUnread || error instanceof NotOnBoard) {
        return Effect.fail(new BoardFailed({ message: error.message }))
      }
      return Effect.die(error)
    }
  })

export class BoardStore extends Context.Service<
  BoardStore,
  {
    // The board as it is: its fields and their options, the issue types, the views.
    readonly read: (board: BoardRef) => Effect.Effect<BoardState, BoardFailed>
    // For each removal a plan leaves to a person, how many items or issues hold the value it
    // would take away, by removalKey: what the person is told the removal touches.
    readonly countHolders: (
      state: BoardState,
      removals: ReadonlyArray<BoardRemoval>,
    ) => Effect.Effect<ReadonlyMap<string, number>, BoardFailed>
    // One step of the plan, written on the board `state` was read from.
    readonly apply: (state: BoardState, step: BoardStep) => Effect.Effect<void, BoardFailed>
    // The repository whose issues the Ready check speaks for.
    readonly repository: Effect.Effect<string, BoardFailed>
    // The open issues of `repo` at the board's first status, each with its Ready verdict.
    readonly atFirstStatus: (rules: ReadyRules, repo: string) => Effect.Effect<ProjectIssue[], BoardFailed>
    // One issue moved to the ready status.
    readonly moveToReady: (target: ReadyTarget) => Effect.Effect<void, BoardFailed>
  }
>()('@lntt/lntt/board/BoardStore') {}
