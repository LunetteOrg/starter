import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { StdinMemory } from '../../platform/stdin.ts'
import { CliTest } from '../../testing/cli.ts'
import { RefCacheMemory, RefTitlesMemory } from '../adapters/memory.ts'
import { RefsLayer, refs } from './refs.ts'

// lntt refs's Command over Command.runWith, on the memory adapters given through RefsLayer: where
// the text comes from, and what a missing one is.
const lntt = (args: string[], stdin: string | null, unread?: string) =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(Command.runWith(refs, { version: 'test' })(args)).pipe(Effect.option)
    return {
      error: failure._tag === 'Some' ? failure.value : null,
      out: (yield* TestConsole.logLines).join('\n'),
      err: (yield* TestConsole.errorLines).join('\n'),
    }
  }).pipe(
    Effect.provideService(
      RefsLayer,
      Layer.mergeAll(RefTitlesMemory().layer, RefCacheMemory({ text: null }).layer, StdinMemory(stdin, unread)),
    ),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )

const refsOf = (out: string) => (JSON.parse(out) as { refs: { ref: string }[] }).refs.map((r) => r.ref)

describe('lntt refs', () => {
  it.effect('the text of the arguments, one line each; without them, stdin', () =>
    Effect.gen(function* () {
      const args = yield* lntt(['#1', 'and', 'o/x#2'], null)
      assert.deepStrictEqual([args.error, refsOf(args.out)], [null, ['o/r#1', 'o/x#2']])
      const piped = yield* lntt([], 'see #3')
      assert.deepStrictEqual([piped.error, refsOf(piped.out)], [null, ['o/r#3']])
    }),
  )

  it.effect('no text and a terminal on stdin is a usage error that says what to give', () =>
    Effect.gen(function* () {
      const r = yield* lntt([], null)
      assert.ok(r.error !== null && CliError.isCliError(r.error))
      assert.strictEqual(r.err, 'lntt refs: give the text, or pipe it on stdin')
    }),
  )

  it.effect('a stdin that cannot be read is a failure labelled lntt refs', () =>
    Effect.gen(function* () {
      const r = yield* lntt([], '', 'EISDIR: illegal operation on a directory, read')
      assert.strictEqual(
        (r.error as { message: string }).message,
        'lntt refs: EISDIR: illegal operation on a directory, read',
      )
    }),
  )
})
