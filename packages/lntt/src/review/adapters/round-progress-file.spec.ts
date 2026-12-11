import { assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import * as TestClock from 'effect/testing/TestClock'
import { Git } from '../../platform/git.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { RoundProgress } from '../ports/round-progress.ts'
import { RoundProgressFile } from './round-progress-file.ts'

const GIT_DIR = '/repo/.git'
const PROGRESS = `${GIT_DIR}/lntt-review.progress`

function setup(dirs = [GIT_DIR]) {
  const fs = memoryFileSystem({ dirs })
  const git = Git.memory({ gitDir: Effect.succeed(GIT_DIR) })
  return { fs, layer: RoundProgressFile.pipe(Layer.provide(Layer.merge(fs.layer, git))) }
}

describe('the progress file', () => {
  it.effect('nothing before a start; a start empties it; each event a line with its time', () => {
    const { fs, layer } = setup()
    return Effect.gen(function* () {
      const progress = yield* RoundProgress
      yield* fs.put(PROGRESS, '{"type":"done"}\n')
      yield* progress.emit({ type: 'beat' })
      assert.strictEqual(fs.text(PROGRESS), '{"type":"done"}\n', "an event before a start leaves the last round's file")
      assert.strictEqual(yield* progress.started, false)
      yield* progress.start
      assert.strictEqual(fs.text(PROGRESS), '')
      yield* TestClock.adjust(Duration.millis(1500))
      yield* progress.emit({ type: 'round', round: 1 })
      yield* progress.emit({ type: 'done' })
      assert.strictEqual(fs.text(PROGRESS), '{"t":1500,"type":"round","round":1}\n{"t":1500,"type":"done"}\n')
      assert.strictEqual(yield* progress.started, true)
    }).pipe(Effect.provide(layer))
  })

  it.effect('one that cannot be written is no failure: the command goes on, its events unwritten', () => {
    const { fs, layer } = setup([])
    return Effect.gen(function* () {
      const progress = yield* RoundProgress
      yield* progress.start
      yield* progress.emit({ type: 'round' })
      assert.strictEqual(yield* progress.started, false)
      assert.strictEqual(fs.text(PROGRESS), undefined)
    }).pipe(Effect.provide(layer))
  })

  it.effect('an event that cannot be written once started is no failure', () => {
    const { fs } = setup()
    const full = Layer.effect(FileSystem.FileSystem)(
      Effect.map(FileSystem.FileSystem, (inner) => ({
        ...inner,
        writeFileString: (path: string, text: string, options?: Parameters<typeof inner.writeFileString>[2]) =>
          options?.flag === 'a'
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: 'WriteZero',
                  module: 'FileSystem',
                  method: 'writeFileString',
                  pathOrDescriptor: path,
                }),
              )
            : inner.writeFileString(path, text, options),
      })),
    ).pipe(Layer.provide(fs.layer))
    const git = Git.memory({ gitDir: Effect.succeed(GIT_DIR) })
    return Effect.gen(function* () {
      const progress = yield* RoundProgress
      yield* progress.start
      yield* progress.emit({ type: 'round' })
      assert.strictEqual(fs.text(PROGRESS), '')
      assert.strictEqual(yield* progress.started, true)
    }).pipe(Effect.provide(RoundProgressFile.pipe(Layer.provide(Layer.merge(full, git)))))
  })

  it.effect('a removal says whether there was one', () => {
    const { fs, layer } = setup()
    return Effect.gen(function* () {
      const progress = yield* RoundProgress
      assert.strictEqual(yield* progress.remove, false)
      yield* progress.start
      assert.strictEqual(yield* progress.remove, true)
      assert.strictEqual(fs.text(PROGRESS), undefined)
    }).pipe(Effect.provide(layer))
  })
})
