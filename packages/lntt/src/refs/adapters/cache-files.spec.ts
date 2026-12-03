import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import { Git } from '../../platform/git.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { CACHE_FILE, GH_TIMEOUT_MS } from '../domain/refs.ts'
import { RefCache } from '../ports/ref-cache.ts'
import { RefCacheFiles } from './cache-files.ts'

const GIT_DIR = '/repo/.git'
const FILE = `${GIT_DIR}/${CACHE_FILE}`

// RefCacheFiles over git in memory, whose git directory is `gitDir`, on a file system in memory.
const files = (gitDir: Effect.Effect<string> | null = Effect.succeed(GIT_DIR)) => {
  const fs = memoryFileSystem({ dirs: [GIT_DIR] })
  const layer = RefCacheFiles.pipe(
    Layer.provide(Layer.mergeAll(fs.layer, Git.memory(gitDir === null ? {} : { gitDir }))),
  )
  return { fs, layer }
}

describe('RefCacheFiles', () => {
  it.effect('a file in the git directory, replaced through a renamed file merged with what it held', () => {
    const f = files()
    return Effect.gen(function* () {
      const cache = yield* RefCache
      assert.deepStrictEqual(yield* cache.read, { text: null })
      yield* f.fs.put(FILE, 'before')
      yield* cache.write((text) => `${text} and after`)
      assert.strictEqual(f.fs.text(FILE), 'before and after')
      assert.deepStrictEqual([...f.fs.files.keys()], [FILE], 'no temporary file left')
      assert.deepStrictEqual(yield* cache.read, { text: 'before and after' })
    }).pipe(Effect.provide(f.layer))
  })

  it.effect('a cache that cannot be replaced is let go, and leaves no temporary file behind', () => {
    const f = files()
    return Effect.gen(function* () {
      yield* f.fs.dir(FILE)
      yield* Effect.flatMap(RefCache, (cache) => cache.write(() => 'x'))
      assert.deepStrictEqual([...f.fs.files.keys()], [])
    }).pipe(Effect.provide(f.layer))
  })

  it.effect('outside a repository, or with a git that does not answer in time: no place for a cache', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Effect.flatMap(RefCache, (c) => c.read).pipe(Effect.provide(files(null).layer)), null)
      const fiber = yield* Effect.forkChild(
        Effect.flatMap(RefCache, (c) => c.read).pipe(Effect.provide(files(Effect.never).layer)),
      )
      yield* TestClock.adjust(GH_TIMEOUT_MS)
      assert.strictEqual(yield* Fiber.join(fiber), null)
    }),
  )
})
