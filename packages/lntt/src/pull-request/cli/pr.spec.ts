import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { CliTest } from '../../testing/cli.ts'
import { PullRequestLayer, pr } from './pr.ts'

// lntt pr's Command over Command.runWith, on a configuration in memory given through
// PullRequestLayer.
const lntt = (args: string[], invalid: string | null = null) =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(Command.runWith(pr, { version: 'test' })(args)).pipe(Effect.option)
    return { error: failure._tag === 'Some' ? failure.value : null, out: (yield* TestConsole.logLines).join('\n') }
  }).pipe(
    Effect.provideService(PullRequestLayer, ProjectConfigMemory({ data: {}, invalid }).layer),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )

describe('lntt pr', () => {
  it.effect('block prints the block; a failure is labelled lntt pr', () =>
    Effect.gen(function* () {
      const ok = yield* lntt(['block'])
      assert.strictEqual(ok.error, null)
      assert.match(ok.out, /^## 🔁 Retrospective\n<!-- retro:start -->/)
      const invalid = yield* lntt(['block'], 'the file does not match the schema')
      assert.strictEqual((invalid.error as { message: string }).message, 'lntt pr: the file does not match the schema')
    }),
  )

  it.effect('an argument to block, or another subcommand, is a usage error', () =>
    Effect.gen(function* () {
      for (const args of [['block', 'extra'], ['nope']]) {
        const r = yield* lntt(args)
        assert.ok(r.error !== null && CliError.isCliError(r.error), args.join(' '))
      }
    }),
  )
})
