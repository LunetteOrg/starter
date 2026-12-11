// `lntt review <args>` on a branch in memory (./review-branch.ts): its exit code (2 a usage error), what it
// printed, the message the runner prints after it, and the query it left to the runner.

import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { type DocumentQuery, PendingQuery } from '../ports/document.ts'
import { ReviewEnded, ReviewLayer } from '../review/cli/outcome.ts'
import { review } from '../review/cli/review.ts'
import { CliTest } from './cli.ts'
import { reviewWorld } from './review-branch.ts'

export const lnttReview = (args: string[], world = reviewWorld()) => {
  const pending: { query: DocumentQuery | null } = { query: null }
  return Effect.gen(function* () {
    const result = yield* Effect.result(Command.runWith(review, { version: 'test' })(args))
    const error = result._tag === 'Failure' ? result.failure : null
    const usage = error !== null && CliError.isCliError(error)
    const message = error === null || usage ? '' : error.message
    return {
      code: error === null ? 0 : usage ? 2 : error instanceof ReviewEnded ? error.exitCode : 1,
      out: (yield* TestConsole.logLines).join('\n'),
      err: [...(yield* TestConsole.errorLines), ...(message === '' ? [] : [message])].join('\n'),
      query: pending.query,
    }
  }).pipe(
    Effect.provideService(ReviewLayer, world.ports()),
    Effect.provideService(PendingQuery, pending),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}
