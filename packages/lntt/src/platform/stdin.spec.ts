import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import * as Stdio from 'effect/Stdio'
import * as Stream from 'effect/Stream'
import { Stdin } from '../ports/stdin.ts'
import { memoryFileSystem } from '../testing/file-system.ts'
import { StdinLive } from './stdin.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

// StdinLive over Effect's Stdio in memory (`stdin` its stream) and a file system in memory, where
// /dev/stdin is a directory when `directory`.
const read = (stdin: Stream.Stream<Uint8Array, PlatformError.PlatformError>, directory = false) =>
  Effect.flatMap(Stdin, (s) => Effect.result(s.read)).pipe(
    Effect.provide(
      StdinLive.pipe(
        Layer.provide(
          Layer.mergeAll(Stdio.layerTest({ stdin }), memoryFileSystem({ dirs: directory ? ['/dev/stdin'] : [] }).layer),
        ),
      ),
    ),
  )

describe('StdinLive', () => {
  it.effect('the whole text piped, its chunks joined, a character split between two kept whole', () =>
    Effect.gen(function* () {
      const e = bytes('é')
      const out = yield* read(Stream.make(bytes('feat/1/a '), e.slice(0, 1), e.slice(1), bytes('\nfix/2/b')))
      assert.deepStrictEqual(out._tag === 'Success' && out.success, 'feat/1/a é\nfix/2/b')
    }),
  )

  it.effect('a directory on stdin is unread, as a read of it says', () =>
    Effect.gen(function* () {
      const out = yield* read(Stream.empty, true)
      assert.strictEqual(
        out._tag === 'Failure' && out.failure.message,
        'EISDIR: illegal operation on a directory, read',
      )
    }),
  )

  it.effect('a stream that fails is unread, with its message', () =>
    Effect.gen(function* () {
      const failing = Stream.fail(
        PlatformError.systemError({ _tag: 'Unknown', module: 'Stdio', method: 'stdin', description: 'EAGAIN' }),
      )
      const out = yield* read(failing)
      assert.ok(out._tag === 'Failure' && /EAGAIN/.test(out.failure.message))
      const halfway = yield* read(Stream.concat(Stream.make(bytes('feat/1/a')), failing))
      assert.ok(halfway._tag === 'Failure' && /EAGAIN/.test(halfway.failure.message), 'no partial text')
    }),
  )
})
