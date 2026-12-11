// `lntt review cost`: what the rounds of the current branch cost.

import * as Console from 'effect/Console'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { documentFlags, PendingQuery } from '../../ports/document.ts'
import { failure, ReviewLayer } from './outcome.ts'

export const cost = Command.make('cost', documentFlags, ({ json, query }) =>
  Effect.gen(function* () {
    const layer = yield* ReviewLayer
    // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
    const app = yield* Effect.promise(() => import('../app/cost.ts'))
    const { line, document } = yield* app.cost.pipe(Effect.provide(layer), Effect.mapError(failure))
    if (Option.isSome(query)) {
      ;(yield* PendingQuery).query = {
        input: JSON.stringify(document),
        expression: query.value,
        json,
        command: 'lntt review',
      }
      return
    }
    yield* Console.log(json ? JSON.stringify(document, null, 2) : line)
  }),
).pipe(Command.withDescription("what the current branch's rounds cost: the line of the pull request's Review cost"))
