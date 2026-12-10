// The driver on Effect of the loaders' asks (src/ci/domain/asks.ts), over the area's ports. What a
// loader or an ask throws is a CiFailed, reported by its message.

import * as Effect from 'effect/Effect'
import type { Ask, Asks } from '../domain/asks.ts'
import { CiFailed } from '../domain/errors.ts'
import { CiFiles } from '../ports/ci-files.ts'
import { CircleCi } from '../ports/circleci.ts'
import { Commands } from '../ports/commands.ts'
import { LocalCommit } from '../ports/local-commit.ts'
import { Machine } from '../ports/machine.ts'

const failed = (error: unknown) =>
  error instanceof CiFailed ? error : new CiFailed({ message: error instanceof Error ? error.message : String(error) })

const answer = (ask: Ask) =>
  Effect.gen(function* () {
    switch (ask.kind) {
      case 'read':
        return yield* (yield* CiFiles).read(ask.path)
      case 'list':
        return yield* (yield* CiFiles).list(ask.dir)
      case 'workflow':
        return yield* (yield* CiFiles).workflow(ask.file, ask.text)
      case 'onPath':
        return yield* (yield* Commands).onPath(ask.command)
      case 'node':
        return (yield* Machine).node
      case 'changed':
        return yield* (yield* LocalCommit).changedAgainst(ask.branch)
      case 'process':
        return yield* (yield* CircleCi).process(ask.path, ask.text, ask.parameters)
    }
  })

// Runs a loader to its end: each ask's failure is thrown into it, where it may catch it.
export const runAsks = <A>(steps: Asks<A>) =>
  Effect.gen(function* () {
    const advance = (move: () => IteratorResult<Ask, A>) => Effect.try({ try: move, catch: failed })
    let next = yield* advance(() => steps.next())
    while (!next.done) {
      const result = yield* Effect.result(answer(next.value))
      next =
        result._tag === 'Failure'
          ? yield* advance(() => steps.throw(result.failure))
          : yield* advance(() => steps.next(result.success))
    }
    return next.value
  })
