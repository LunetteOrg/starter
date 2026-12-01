import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { ProjectConfigMemory } from '../adapters/memory.ts'
import { setValue } from './set.ts'

describe('lntt set', () => {
  it.effect('asks the port to set the key to the value; with no file it fails as NoConfig', () => {
    const memory = ProjectConfigMemory({ data: {} })
    return Effect.gen(function* () {
      yield* setValue('project.phase', 'development')
      assert.deepStrictEqual(memory.sets, [{ key: 'project.phase', value: 'development' }])
      const none = ProjectConfigMemory({ data: null })
      const failed = yield* Effect.flip(setValue('project.phase', 'x').pipe(Effect.provide(none.layer)))
      assert.strictEqual(failed._tag, 'NoConfig')
      assert.deepStrictEqual(none.sets, [])
    }).pipe(Effect.provide(memory.layer))
  })
})
