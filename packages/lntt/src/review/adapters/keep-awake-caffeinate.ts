// macOS's caffeinate keeps the machine awake while this process runs. Its release is its own
// `-w <pid>`: it exits with this process, however that ends, so it runs in a scope of its own that
// nothing closes, in a process group of its own, and does not keep the process alive. Where there is
// none (not macOS, not installed) the round goes on without it; any other failure to start it is the
// round's.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import * as Scope from 'effect/Scope'
import { start } from '../../platform/process.ts'
import { Pids } from '../../worktree/ports/lock-files.ts'
import { KeepAwake, KeepAwakeFailed } from '../ports/keep-awake.ts'

export const KeepAwakeCaffeinate = Layer.effect(KeepAwake)(
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const { self } = yield* Pids
    return KeepAwake.of({
      untilExit: Effect.gen(function* () {
        const own = yield* Scope.make()
        const letGo = yield* start('caffeinate', ['-i', '-w', String(self)], {
          stdin: 'ignore',
          stdout: 'ignore',
          stderr: 'ignore',
          detached: true,
        }).pipe(
          Scope.provide(own),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.map((handle) => handle.unref),
          Effect.catchTag('PlatformError', (error) =>
            error.reason._tag === 'NotFound'
              ? Effect.succeed(Effect.void)
              : Effect.fail(new KeepAwakeFailed({ message: error.message })),
          ),
        )
        yield* letGo.pipe(Effect.ignore)
      }),
    })
  }),
)
