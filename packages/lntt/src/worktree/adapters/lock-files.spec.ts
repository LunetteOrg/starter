import { assert, describe, it } from '@effect/vitest'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { LockFiles } from '../ports/lock-files.ts'
import { LockFilesFs } from './lock-files.ts'

const DIR = '/repo/.git'
const LOCK = `${DIR}/lntt-review.lock`

function world(options: { linkFails?: boolean } = {}) {
  const fs = memoryFileSystem({ dirs: [DIR], ...options })
  return { fs, layer: LockFilesFs.pipe(Layer.provide(fs.layer)) }
}

describe('LockFilesFs', () => {
  it.effect('creates a lock whole by linking a file that holds its text, then removes that file', () => {
    const w = world()
    return Effect.gen(function* () {
      const files = yield* LockFiles
      assert.strictEqual(yield* files.create(LOCK, '100 lntt review'), true)
      assert.strictEqual(w.fs.text(LOCK), '100 lntt review')
      assert.strictEqual(w.fs.links.count, 1)
      assert.deepStrictEqual([...w.fs.files.keys()], [LOCK], 'the file linked to the lock is gone')
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('a lock already there is not created again, and the file linked is removed', () => {
    const w = world()
    return Effect.gen(function* () {
      yield* w.fs.put(LOCK, '200 lntt review')
      assert.strictEqual(yield* (yield* LockFiles).create(LOCK, '100 lntt review'), false)
      assert.strictEqual(w.fs.text(LOCK), '200 lntt review')
      assert.deepStrictEqual([...w.fs.files.keys()], [LOCK])
    }).pipe(Effect.provide(w.layer))
  })

  it.effect('reads a lock with when it was touched, touches it, and removes it; one gone reads as none', () => {
    const w = world()
    return Effect.gen(function* () {
      const files = yield* LockFiles
      yield* w.fs.put(LOCK, '200 lntt review', 5000)
      const now = yield* Clock.currentTimeMillis
      assert.deepStrictEqual(yield* files.read(LOCK), { text: '200 lntt review', touchedAt: now - 5000 })
      yield* files.touch(LOCK, now)
      assert.strictEqual((yield* files.read(LOCK))?.touchedAt, now)
      yield* files.remove(LOCK)
      yield* files.remove(LOCK)
      assert.strictEqual(yield* files.read(LOCK), null)
    }).pipe(Effect.provide(w.layer))
  })
})
