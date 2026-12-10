// Going on past a failure: one wrong issue, or one failed step, does not leave the others behind;
// the run fails after all of them, naming each.

import * as Effect from 'effect/Effect'
import { CandidateFailed } from '../../ports/candidate-repository.ts'

export const failed = (message: string) => Effect.fail(new CandidateFailed({ message }))

// Runs `step` on each number, going on past a failure; the failures are returned.
export const eachIssue = <E extends { readonly message: string }, R>(
  numbers: number[],
  step: (number: number) => Effect.Effect<void, E, R>,
) =>
  Effect.gen(function* () {
    const failures: string[] = []
    for (const number of numbers) {
      const result = yield* Effect.result(step(number))
      if (result._tag === 'Failure') failures.push(`#${number}: ${result.failure.message}`)
    }
    return failures
  })

export const failIfAny = (failures: string[], what: string) =>
  failures.length > 0 ? failed(`${what}: ${failures.join('; ')}`) : Effect.void

// The errors of steps that go on past each other, joined.
export const together = <R>(steps: Effect.Effect<unknown, { readonly message: string }, R>[]) =>
  Effect.gen(function* () {
    const errors: string[] = []
    for (const step of steps) {
      const result = yield* Effect.result(step)
      if (result._tag === 'Failure') errors.push(result.failure.message)
    }
    if (errors.length > 0) return yield* failed(errors.join('; '))
  })
