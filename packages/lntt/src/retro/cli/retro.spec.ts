import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { retrospectiveBlock, retrospectiveRules } from '../../pull-request/domain/retrospective.ts'
import { CliTest } from '../../testing/cli.ts'
import { RetroThreadMemory } from '../adapters/memory.ts'
import { RetroLayer, retro } from './retro.ts'

// lntt retro's Command over Command.runWith, on RetroThreadMemory given through RetroLayer: which
// arguments reach the use case, and the dry run asked of the layer.
const lntt = (args: string[]) => {
  const thread = RetroThreadMemory({
    repository: 'o/r',
    comments: { 12: [{ id: 9, body: retrospectiveBlock(retrospectiveRules({})) }] },
  })
  const dryRuns: boolean[] = []
  const layer = ({ dryRun }: { dryRun: boolean }) =>
    Effect.sync(() => {
      dryRuns.push(dryRun)
      return Layer.mergeAll(thread.layer, ProjectConfigMemory({ data: {} }).layer)
    })
  return Effect.gen(function* () {
    const failure = yield* Effect.flip(Command.runWith(retro, { version: 'test' })(args)).pipe(Effect.option)
    return {
      error: failure._tag === 'Some' ? failure.value : null,
      out: (yield* TestConsole.logLines).join('\n'),
      writes: thread.writes,
      dryRuns,
    }
  }).pipe(
    Effect.provideService(RetroLayer, layer),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}

describe('lntt retro', () => {
  it.effect('add joins the words of the item, on the pull request --pr names', () =>
    Effect.gen(function* () {
      const r = yield* lntt(['add', '--label', 'friction', '--pr', '12', 'a', 'CI', 'run'])
      assert.strictEqual(r.error, null)
      assert.strictEqual(r.out, 'retro: added under "Friction" on #12.')
      assert.match(r.writes[0]?.body ?? '', /\*\*Friction:\*\* a CI run/)
      assert.deepStrictEqual(r.dryRuns, [false])
    }),
  )

  it.effect('--dry-run asks the layer for a dry run', () =>
    Effect.gen(function* () {
      const r = yield* lntt(['add', '--label', 'friction', '--pr', '12', '--dry-run', 'x'])
      assert.deepStrictEqual([r.error, r.dryRuns], [null, [true]])
    }),
  )

  it.effect('a refusal is labelled lntt retro', () =>
    Effect.gen(function* () {
      const r = yield* lntt(['add', '--label', 'cost', '--pr', '12', 'x'])
      assert.match((r.error as { message: string }).message, /^lntt retro: no label "cost"/)
    }),
  )

  it.effect('no --label, an empty one, no item, or a --pr that is not a number is a usage error', () =>
    Effect.gen(function* () {
      for (const args of [
        ['add', 'x'],
        ['add', '--label', ' ', 'x'],
        ['add', '--label', 'friction'],
        ['add', '--label', 'friction', '--pr', 'abc', 'x'],
        ['add', '--label', 'friction', '--pr', '0', 'x'],
        ['nope'],
      ]) {
        const r = yield* lntt(args)
        assert.ok(r.error !== null && CliError.isCliError(r.error), args.join(' '))
      }
    }),
  )
})
