import { assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as PlatformError from 'effect/PlatformError'
import * as TestClock from 'effect/testing/TestClock'
import { memoryFileSystem } from '../../testing/file-system.ts'
import type { ClosedFinding } from '../domain/ledger.ts'
import type { ReviewState } from '../domain/state.ts'
import { Ledger } from '../ports/ledger.ts'
import { ledgerIn } from './ledger-fs.ts'

const DIR = '/repo/.git/lntt-review'
const STATE = `${DIR}/state/feat%2F1%2Fx.json`
const CLOSED = `${DIR}/ledger/feat%2F1%2Fx.json`
const BRANCH = 'feat/1/x'
const STATE_OF = { branch: BRANCH, round: 1, reviewed: 'c2', result: { findings: [] } } as unknown as ReviewState

// The ledger under DIR; `place` counts the times the place was looked for.
function setup() {
  const fs = memoryFileSystem({ dirs: ['/repo/.git'] })
  const place = { looked: 0 }
  const layer = Layer.effect(Ledger)(
    ledgerIn(
      Effect.sync(() => {
        place.looked++
        return DIR
      }),
    ),
  ).pipe(Layer.provide(fs.layer))
  return { fs, place, layer }
}

describe('the ledger as files', () => {
  it.effect('each branch has a file of each kind of its own, its folders created, read back with where it is', () => {
    const { fs, layer } = setup()
    return Effect.gen(function* () {
      const ledger = yield* Ledger
      assert.strictEqual(yield* ledger.state(BRANCH), null, 'no state yet')
      assert.strictEqual(yield* ledger.closed(BRANCH), null, 'nothing closed yet')
      yield* TestClock.adjust(Duration.minutes(90))
      yield* ledger.saveState(STATE_OF)
      yield* ledger.saveClosed(BRANCH, [{ id: 'f1' } as ClosedFinding])
      assert.strictEqual(fs.text(STATE), `${JSON.stringify(STATE_OF, null, 2)}\n`)
      assert.strictEqual(fs.text(CLOSED), `${JSON.stringify({ branch: BRANCH, closed: [{ id: 'f1' }] }, null, 2)}\n`)
      const saved = yield* ledger.state(BRANCH)
      assert.deepStrictEqual([saved?.where, saved?.text], [STATE, fs.text(STATE)])
      assert.strictEqual(saved?.updated.toISOString(), '1970-01-01T01:30:00.000Z')
      assert.strictEqual((yield* ledger.closed(BRANCH))?.where, CLOSED)
    }).pipe(Effect.provide(layer))
  })

  it.effect('a removal says whether there was one; a branch with either is listed, a name of none is not', () => {
    const { fs, layer } = setup()
    return Effect.gen(function* () {
      const ledger = yield* Ledger
      assert.deepStrictEqual(yield* ledger.branches, [], 'folders not there yet')
      yield* fs.put(STATE, '{')
      yield* fs.put(`${DIR}/ledger/feat%2F2%2Fy.json`, '{}')
      yield* fs.put(`${DIR}/state/Fix%2FA.json`, '{}')
      assert.deepStrictEqual((yield* ledger.branches).sort(), [BRANCH, 'feat/2/y'])
      assert.deepStrictEqual([yield* ledger.removeState(BRANCH), yield* ledger.removeState(BRANCH)], [true, false])
      assert.strictEqual(yield* ledger.removeClosed('feat/2/y'), true)
      assert.isString(fs.text(`${DIR}/state/Fix%2FA.json`))
    }).pipe(Effect.provide(layer))
  })

  it.effect('a file system that keeps no time gives the epoch', () => {
    const { fs } = setup()
    const timeless = Layer.effect(FileSystem.FileSystem)(
      Effect.map(FileSystem.FileSystem, (inner) => ({
        ...inner,
        stat: (path: string) => Effect.map(inner.stat(path), (info) => ({ ...info, mtime: Option.none<Date>() })),
      })),
    ).pipe(Layer.provide(fs.layer))
    return Effect.gen(function* () {
      yield* TestClock.adjust(Duration.minutes(90))
      const ledger = yield* ledgerIn(Effect.succeed(DIR))
      yield* ledger.saveState(STATE_OF)
      assert.strictEqual((yield* ledger.state(BRANCH))?.updated.getTime(), 0)
    }).pipe(Effect.provide(timeless))
  })

  it.effect('a folder it may not list is a failure, never no branch', () => {
    const { fs } = setup()
    const refusing = Layer.effect(FileSystem.FileSystem)(
      Effect.map(FileSystem.FileSystem, (inner) => ({
        ...inner,
        readDirectory: (path: string) =>
          Effect.fail(
            PlatformError.systemError({
              _tag: 'PermissionDenied',
              module: 'FileSystem',
              method: 'readDirectory',
              pathOrDescriptor: path,
            }),
          ),
      })),
    ).pipe(Layer.provide(fs.layer))
    return Effect.gen(function* () {
      const ledger = yield* ledgerIn(Effect.succeed(DIR))
      assert.match((yield* Effect.flip(ledger.branches)).message, /PermissionDenied/)
    }).pipe(Effect.provide(refusing))
  })

  it.effect('the place is looked for once, on first use; one that cannot be found fails every operation', () => {
    const { fs, place, layer } = setup()
    return Effect.gen(function* () {
      const ledger = yield* Ledger
      assert.strictEqual(place.looked, 0)
      yield* ledger.ready
      yield* ledger.state(BRANCH)
      assert.strictEqual(place.looked, 1)
      const lost = yield* ledgerIn(Effect.fail({ message: 'review.stateDir must be an absolute path' })).pipe(
        Effect.provide(fs.layer),
      )
      for (const asked of [lost.ready, lost.state(BRANCH), lost.saveState(STATE_OF), lost.branches])
        assert.strictEqual(
          (yield* Effect.flip(asked as typeof lost.ready)).message,
          'review.stateDir must be an absolute path',
        )
    }).pipe(Effect.provide(layer))
  })
})
