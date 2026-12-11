import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import { ChildProcessSpawner } from 'effect/process'
import { memorySpawner, type Said } from '../../testing/spawner.ts'
import { PidsMemory } from '../../worktree/adapters/memory.ts'
import { KeepAwake } from '../ports/keep-awake.ts'
import { KeepAwakeCaffeinate } from './keep-awake-caffeinate.ts'

const pids = PidsMemory({ self: 4242, running: [] })
const untilExit = Effect.flatMap(KeepAwake, (awake) => awake.untilExit)
const over = (said: Said) => {
  const spawner = memorySpawner(() => said)
  return { asked: spawner.asked, layer: KeepAwakeCaffeinate.pipe(Layer.provide(Layer.merge(spawner.layer, pids))) }
}

describe('the Mac kept awake while lntt runs', () => {
  it.effect('caffeinate -w its own pid, in a group of its own, let go of', () => {
    const { asked, layer } = over({})
    return Effect.gen(function* () {
      yield* untilExit
      assert.deepStrictEqual(asked, [
        { command: 'caffeinate', args: ['-i', '-w', '4242'], detached: true, released: true },
      ])
    }).pipe(Effect.provide(layer))
  })

  it.effect('with no caffeinate (not macOS, not installed) the round goes on', () => {
    const { asked, layer } = over('missing')
    return Effect.gen(function* () {
      assert.strictEqual((yield* Effect.result(untilExit))._tag, 'Success')
      assert.deepStrictEqual(
        asked.map(({ command }) => command),
        ['caffeinate'],
        'it was looked for',
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('one that cannot start for another reason is a failure', () => {
    const denied = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
      ChildProcessSpawner.make(() =>
        Effect.fail(
          PlatformError.systemError({
            _tag: 'PermissionDenied',
            module: 'ChildProcess',
            method: 'spawn',
            pathOrDescriptor: 'caffeinate',
          }),
        ),
      ),
    )
    return Effect.gen(function* () {
      const failure = yield* Effect.flip(untilExit)
      assert.strictEqual(failure._tag, 'KeepAwakeFailed')
      assert.match(failure.message, /caffeinate/)
    }).pipe(Effect.provide(KeepAwakeCaffeinate.pipe(Layer.provide(Layer.merge(denied, pids)))))
  })
})
