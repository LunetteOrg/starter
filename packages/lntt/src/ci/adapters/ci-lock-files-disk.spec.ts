import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { CiLockFiles, type CiLockFilesFailed } from '../ports/ci-lock-files.ts'
import { CiLockFilesDisk } from './ci-lock-files-disk.ts'
import { CiProcessesMemory } from './memory.ts'

const DIR = '/cache/lntt'
const PATH = `${DIR}/ci-local.lock`

const over = (fs: Layer.Layer<FileSystem.FileSystem>) =>
  CiLockFilesDisk({ dir: DIR }).pipe(
    Layer.provide(Layer.merge(fs, CiProcessesMemory({ self: 1000, running: new Set() }))),
  )

// A file system that refuses `method`.
const refuse = (method: string) => () =>
  Effect.fail(
    PlatformError.systemError({
      _tag: 'PermissionDenied',
      module: 'FileSystem',
      method,
      cause: new Error(`EACCES: ${method}`),
    }),
  )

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

  it.effect('what the file system refuses is a CiLockFilesFailed with its reason, never an answer', () => {
    const refusing = FileSystem.layerNoop({
      makeDirectory: refuse('mkdir'),
      readFileString: refuse('read'),
      writeFileString: refuse('write'),
      remove: refuse('unlink'),
    })
    return Effect.gen(function* () {
      const files = yield* CiLockFiles
      for (const [operation, reason] of [
        [files.prepare(PATH), 'EACCES: mkdir'],
        [files.read(PATH), 'EACCES: read'],
        [files.claim(PATH, 'x'), 'EACCES: write'],
        [files.publish(PATH, 'x'), 'EACCES: write'],
        [files.replace(PATH, 'x'), 'EACCES: write'],
        [files.remove(PATH), 'EACCES: unlink'],
      ] as const) {
        const error = yield* Effect.flip(operation as Effect.Effect<unknown, CiLockFilesFailed>)
        assert.deepStrictEqual([error._tag, error.message], ['CiLockFilesFailed', reason])
      }
    }).pipe(Effect.provide(over(refusing)))
  })

  it.effect('a record written aside that cannot take its path is a CiLockFilesFailed too', () => {
    const refusing = FileSystem.layerNoop({
      writeFileString: () => Effect.void,
      remove: () => Effect.void,
      link: refuse('link'),
      rename: refuse('rename'),
    })
    return Effect.gen(function* () {
      const files = yield* CiLockFiles
      const published = yield* Effect.flip(files.publish(PATH, 'x'))
      assert.deepStrictEqual([published._tag, published.message], ['CiLockFilesFailed', 'EACCES: link'])
      const replaced = yield* Effect.flip(files.replace(PATH, 'x'))
      assert.deepStrictEqual([replaced._tag, replaced.message], ['CiLockFilesFailed', 'EACCES: rename'])
    }).pipe(Effect.provide(over(refusing)))
  })
})
