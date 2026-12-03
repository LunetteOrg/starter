import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { retrospectiveBlock, retrospectiveRules } from '../domain/retrospective.ts'
import { printBlock } from './block.ts'

// printBlock on a configuration in memory (null: no file): its failure and stdout.
const run = (data: Record<string, unknown> | null, invalid: string | null = null) =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(printBlock).pipe(Effect.option)
    return {
      error: failure._tag === 'Some' ? failure.value.message : null,
      out: (yield* TestConsole.logLines).join('\n'),
    }
  }).pipe(Effect.provide(Layer.mergeAll(ProjectConfigMemory({ data, invalid }).layer, Layer.fresh(TestConsole.layer))))

describe('printBlock', () => {
  it.effect("the empty block of the configuration's labels", () =>
    Effect.gen(function* () {
      const r = yield* run({
        delivery: { pullRequest: { retrospective: { heading: '🔁 Retro', lines: ['Friction', 'Review cost'] } } },
      })
      assert.deepStrictEqual(r, {
        error: null,
        out: '## 🔁 Retro\n<!-- retro:start -->\n- **Friction:**\n- **Review cost:**\n<!-- retro:end -->',
      })
    }),
  )

  it.effect('no configuration is the defaults; one that does not validate is its failure', () =>
    Effect.gen(function* () {
      const none = yield* run(null)
      assert.deepStrictEqual(none, { error: null, out: retrospectiveBlock(retrospectiveRules({})).replace(/\n$/, '') })
      const invalid = yield* run({}, '/project/.agents/config.jsonc does not match the schema')
      assert.deepStrictEqual(invalid, { error: '/project/.agents/config.jsonc does not match the schema', out: '' })
    }),
  )
})
