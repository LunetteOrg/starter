import { assert, describe, it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as CliError from 'effect/cli/CliError'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as TestConsole from 'effect/testing/TestConsole'
import { Exit as LnttExit } from './exit.ts'
import { withExitCodes } from './main.ts'

class Failed extends Data.TaggedError('Failed')<{ message: string }> {}

// The code a command ends with, as run-command.ts's teardown reads it, and what it said on stderr.
const ending = <E extends CliError.CliError | { readonly message: string }>(command: Effect.Effect<void, E>) =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(withExitCodes(command))
    const err = (yield* TestConsole.errorLines).join('\n')
    if (Exit.isSuccess(exit)) return { code: 0, err }
    const thrown = Cause.squash(exit.cause)
    return { code: thrown instanceof LnttExit ? thrown.code : null, err }
  }).pipe(Effect.provide(TestConsole.layer))

describe('withExitCodes', () => {
  it.effect('a usage error exits 2, printing nothing more: effect/cli has printed it', () =>
    Effect.gen(function* () {
      const r = yield* ending(Effect.fail(new CliError.ValidationError({ message: 'no' })))
      assert.deepStrictEqual(r, { code: 2, err: '' })
    }),
  )

  it.effect("an area's expected failure exits 1 with its message on stderr", () =>
    Effect.gen(function* () {
      const r = yield* ending(Effect.fail(new Failed({ message: 'lntt board sync: no board in the configuration' })))
      assert.deepStrictEqual(r, { code: 1, err: 'lntt board sync: no board in the configuration' })
    }),
  )

  it.effect('a failure with no message exits 1 and prints no line, not even an empty one', () =>
    Effect.gen(function* () {
      const lines = yield* Effect.exit(withExitCodes(Effect.fail(new Failed({ message: '' })))).pipe(
        Effect.andThen(TestConsole.errorLines),
        Effect.provide(TestConsole.layer),
      )
      assert.deepStrictEqual(lines, [])
      assert.strictEqual((yield* ending(Effect.fail(new Failed({ message: '' })))).code, 1)
    }),
  )

  it.effect('a success keeps its code: 0', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* ending(Effect.void), { code: 0, err: '' })
    }),
  )
})
