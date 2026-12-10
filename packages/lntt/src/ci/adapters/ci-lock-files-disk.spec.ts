import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { CiLockFiles } from '../ports/ci-lock-files.ts'
import { CiLockFilesDisk } from './ci-lock-files-disk.ts'
import { CiProcessesMemory } from './memory.ts'

const DIR = '/cache/lntt'
const PATH = `${DIR}/ci-local.lock`

const over = (fs: Layer.Layer<FileSystem.FileSystem>) =>
  CiLockFilesDisk({ dir: DIR }).pipe(
    Layer.provide(Layer.merge(fs, CiProcessesMemory({ self: 1000, running: new Set() }))),
  )

const systemError = (tag: 'BadResource', method: string, cause: string) =>
  PlatformError.systemError({ _tag: tag, module: 'FileSystem', method, cause: new Error(cause) })

describe('CiLockFilesDisk', () => {
  it.effect('a file is published and claimed once, replaced and removed, with nothing left beside it', () => {
    const fs = memoryFileSystem()
    return Effect.gen(function* () {
      const files = yield* CiLockFiles
      yield* files.prepare(PATH)
      assert.strictEqual(yield* files.read(PATH), null)
      assert.strictEqual(yield* files.modified(PATH), null)
      assert.strictEqual(yield* files.publish(PATH, 'one'), true)
      assert.strictEqual(yield* files.publish(PATH, 'two'), false)
      assert.strictEqual(yield* files.claim(PATH, 'three'), false)
      assert.strictEqual(yield* files.read(PATH), 'one')
      assert.strictEqual(yield* files.modified(PATH), 0)
      yield* files.replace(PATH, 'four')
      assert.strictEqual(yield* files.read(PATH), 'four')
      assert.deepStrictEqual([...fs.files.keys()], [PATH])
      yield* files.remove(PATH)
      yield* files.remove(PATH)
      assert.strictEqual(yield* files.claim(PATH, 'five'), true)
      assert.deepStrictEqual([...fs.files.keys()], [PATH])
    }).pipe(Effect.provide(over(fs.layer)))
  })

  it.effect('a file judged aside goes when it is stale, and comes back when it is not', () => {
    const fs = memoryFileSystem({ dirs: [DIR] })
    return Effect.gen(function* () {
      const files = yield* CiLockFiles
      assert.strictEqual(yield* files.removeIf(PATH, () => Effect.succeed(true)), false)
      yield* fs.put(PATH, 'guard')
      const judged: unknown[] = []
      const judge = (stale: boolean) => (aside: unknown) =>
        Effect.sync(() => {
          judged.push([aside, fs.text(PATH)])
          return stale
        })
      assert.strictEqual(yield* files.removeIf(PATH, judge(false)), false)
      assert.strictEqual(fs.text(PATH), 'guard')
      assert.strictEqual(yield* files.removeIf(PATH, judge(true)), true)
      assert.deepStrictEqual([...fs.files.keys()], [])
      // Out of its path while it is judged.
      assert.deepStrictEqual(judged, [
        [{ text: 'guard', modified: 0 }, undefined],
        [{ text: 'guard', modified: 0 }, undefined],
      ])
    }).pipe(Effect.provide(over(fs.layer)))
  })

  it.effect('what the file system refuses is a CiLockFilesFailed with the system’s reason', () =>
    Effect.gen(function* () {
      const files = yield* CiLockFiles
      const error = yield* Effect.flip(files.prepare(PATH))
      assert.deepStrictEqual(
        [error._tag, error.message],
        ['CiLockFilesFailed', `ENOTDIR: not a directory, mkdir '${DIR}'`],
      )
    }).pipe(
      Effect.provide(
        over(
          FileSystem.layerNoop({
            makeDirectory: (path) =>
              Effect.fail(systemError('BadResource', 'makeDirectory', `ENOTDIR: not a directory, mkdir '${path}'`)),
          }),
        ),
      ),
    ),
  )
})
