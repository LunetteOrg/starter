import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { SyncFailed } from '../sync/ports/shipped.ts'
import { memoryFileSystem } from '../testing/file-system.ts'
import { synced } from './synced.ts'

const files = () => {
  const memory = memoryFileSystem()
  return Layer.mergeAll(memory.layer, Path.layer)
}

describe('synced', () => {
  it.effect('what a sync read cannot do is lntt check’s failure, without the `error: ` of a file', () =>
    Effect.gen(function* () {
      const unread = yield* Effect.flip(synced(Effect.fail(new SyncFailed({ message: 'error: EACCES /p/AGENTS.md' }))))
      assert.deepStrictEqual([unread._tag, unread.message], ['CheckFailed', 'EACCES /p/AGENTS.md'])
      const refused = yield* Effect.flip(synced(Effect.fail(new SyncFailed({ message: 'no frontmatter' }))))
      assert.strictEqual(refused.message, 'no frontmatter')
    }).pipe(Effect.provide(files())),
  )
})
