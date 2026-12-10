// CommandsProcess: the Commands port on Effect's spawner. Each command is a child in a process group
// of its own (a session of its own: no controlling terminal, as on a CI runner), a resource of the
// caller's scope: the scope's release sends SIGTERM to the group, waits up to `killAfterMs` for it
// to go, then sends SIGKILL (docs/adr/effect-in-lntt.md#services).

import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ChildProcessSpawner } from 'effect/process'
import { start, which } from '../../platform/process.ts'
import { CommandNotStarted, Commands } from '../ports/commands.ts'

export const CommandsProcess = Layer.effect(Commands)(
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const onSpawner = Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
    return Commands.of({
      start: ({ argv, cwd, env, output, killAfterMs }) =>
        start(argv[0] as string, argv.slice(1), {
          cwd,
          env,
          extendEnv: true,
          stdin: 'ignore',
          stdout: output,
          stderr: output,
          killSignal: 'SIGTERM',
          forceKillAfter: Duration.millis(killAfterMs),
        }).pipe(
          Effect.map((child) => ({
            group: Number(child.pid),
            exitCode: child.exitCode.pipe(
              Effect.map(Number),
              Effect.orElseSucceed(() => 128),
            ),
            letGo: Effect.ignore(child.unref),
          })),
          Effect.mapError((error) => new CommandNotStarted({ message: error.message })),
          onSpawner,
        ),
      onPath: (command) => onSpawner(which(command)),
    })
  }),
)
