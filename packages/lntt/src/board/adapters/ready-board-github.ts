// ReadyBoardGitHub: the Ready check of one issue (../ports/ready-board.ts) on GitHub, over two
// clients: the repository's token (the Gh service) reads the issues, which the Projects token may
// not see, and the Projects token's client, `projects`, reads and writes the Project; null when the
// run has none. The queries and the reading of their answers are the board adapter's (./github.ts).

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, type GhError, NOT_PERMITTED } from '../../platform/gh.ts'
import { NotOnBoard } from '../domain/ready.ts'
import { ReadyBoard, ReadyBoardFailed, ReadyBoardRefused } from '../ports/ready-board.ts'
import { issueOnBoardOf, issueQuery, itemsQuery, MOVE_TO_READY, waitingOf, waitingQuery } from './github.ts'

const failed = ({ message }: GhError) => new ReadyBoardFailed({ message })

// A token GitHub refuses is a refusal of the board; any other failure is one of the call.
const refusedOrFailed = ({ message }: GhError) =>
  NOT_PERMITTED.test(message) ? new ReadyBoardRefused({ message }) : new ReadyBoardFailed({ message })

const anotherShape = (what: string, error: unknown) =>
  new ReadyBoardFailed({ message: `${what}: an answer of another shape (${(error as Error).message})` })

export const ReadyBoardGitHub = <E, R>(projects: Layer.Layer<Gh, E, R> | null) =>
  Layer.effect(ReadyBoard)(
    Effect.gen(function* () {
      const gh = yield* Gh
      const board = projects === null ? null : yield* Gh.pipe(Effect.provide(projects))
      const onBoard = <A>(call: (client: Gh['Service']) => Effect.Effect<A, GhError>) =>
        board === null
          ? Effect.fail(new ReadyBoardRefused({ message: 'no token with the Projects permission' }))
          : Effect.mapError(call(board), refusedOrFailed)
      return ReadyBoard.of({
        reachable: board !== null,
        waitingOn: Effect.fnUntraced(function* (repo, number) {
          const asked = waitingQuery(repo, number)
          const answer = yield* Effect.mapError(gh.graphqlFields(asked.query, asked.variables), failed)
          return yield* Effect.try({
            try: () => waitingOf(answer, repo),
            catch: (error) => anotherShape(`who waits on #${number}`, error),
          })
        }),
        issue: Effect.fnUntraced(function* (rules, repo, number) {
          const issueAsked = issueQuery(rules, repo, number)
          const itemsAsked = itemsQuery(rules, repo, number)
          const issueAnswer = yield* Effect.mapError(
            gh.graphqlFields(issueAsked.query, issueAsked.variables),
            refusedOrFailed,
          )
          const itemsAnswer = yield* onBoard((client) => client.graphqlFields(itemsAsked.query, itemsAsked.variables))
          return yield* Effect.try({
            try: () => issueOnBoardOf(issueAnswer, itemsAnswer, rules, repo),
            catch: (error) =>
              error instanceof NotOnBoard
                ? new ReadyBoardRefused({ message: error.message })
                : anotherShape(`#${number} on the board`, error),
          })
        }),
        moveToReady: (target) => Effect.asVoid(onBoard((client) => client.graphqlFields(MOVE_TO_READY, { ...target }))),
      })
    }),
  )
