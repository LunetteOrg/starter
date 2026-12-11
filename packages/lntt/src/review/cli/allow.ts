// `lntt review allow <rounds>`: more rounds for the current branch, past delivery.review.maxRounds, as a
// person grants them.

import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import { alreadySaid, ended, ReviewLayer, usageError } from './outcome.ts'

export const allow = Command.make(
  'allow',
  { rounds: Argument.String('rounds').pipe(Argument.withDescription('how many more, a whole number from 1')) },
  ({ rounds }) =>
    Effect.gen(function* () {
      if (!/^\d+$/.test(rounds) || Number(rounds) < 1)
        return yield* usageError('give the rounds to allow, a whole number from 1')
      const layer = yield* ReviewLayer
      // biome-ignore lint/style/noRestrictedImports: loaded with import() when the command runs (docs/adr/lntt-architecture.md)
      const app = yield* Effect.promise(() => import('../app/allow.ts'))
      yield* ended(yield* app.allow(Number(rounds)).pipe(Effect.provide(layer), Effect.mapError(alreadySaid)))
    }),
).pipe(Command.withDescription('more rounds for the current branch, past delivery.review.maxRounds'))
