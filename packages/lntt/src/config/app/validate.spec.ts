import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigMemory } from '../adapters/memory.ts'
import { validateConfig, validation } from './validate.ts'

describe('lntt validate past the schema', () => {
  it('a value that names no entry of its list fails with the file and the reference', () => {
    const { failure } = validation('/p/.agents/config.jsonc', {
      board: { issueTypes: { list: [{ name: 'Bug' }], standalone: 'Feature' } },
    })
    assert.match(failure ?? '', /^\/p\/\.agents\/config\.jsonc: a value names no entry of its list:\n {2}/)
  })

  it('warns of the rounds also when lntt review would refuse a lens for having no brief', () => {
    const review = { maxRounds: 2, warningRounds: 2, reviewers: { story: { with: [{ kind: 'claude' }] } } }
    const { failure, warnings } = validation('/p/.agents/config.jsonc', { delivery: { review } })
    assert.strictEqual(failure, null)
    assert.match(warnings.join('\n'), /no round blocks on blockers only/)
  })

  it.effect('a warning is said on stderr and the file holds; a failure is a ConfigInvalid', () =>
    Effect.gen(function* () {
      yield* validateConfig.pipe(
        Effect.provide(
          ProjectConfigMemory({ data: { delivery: { review: { maxRounds: 3, warningRounds: 3 } } } }).layer,
        ),
      )
      assert.match((yield* TestConsole.errorLines).join('\n'), /^lntt validate: warning: /)
      const failed = yield* Effect.flip(
        validateConfig.pipe(
          Effect.provide(
            ProjectConfigMemory({ data: { board: { issueTypes: { list: [{ name: 'Bug' }], standalone: 'Feature' } } } })
              .layer,
          ),
        ),
      )
      assert.strictEqual(failed._tag, 'ConfigInvalid')
    }).pipe(Effect.provide(Layer.fresh(TestConsole.layer))),
  )
})
