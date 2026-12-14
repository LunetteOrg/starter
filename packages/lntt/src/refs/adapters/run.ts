// spawnerOver: Effect's ChildProcessSpawner over a RefsRun, the function a script gives the
// library's resolveRefs (src/lib/refs.ts) to run git and gh. It lets ./github.ts and ./cache-files.ts
// run over the script's processes as they run over Node's.

import * as Effect from 'effect/Effect'
import * as PlatformError from 'effect/PlatformError'
import { ChildProcessSpawner } from 'effect/process'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import { GH_TIMEOUT_MS, type RefsRun } from '../domain/refs.ts'

const encode = (text: string) => new TextEncoder().encode(text)

// Effect's ChildProcessSpawner over a RefsRun, which runs a command to its end with the timeout:
// its answer is the process's output and exit code; a command missing (`code` ENOENT) is the
// spawner's NotFound, any other rejection (a timeout) a failure to run.
export function spawnerOver(run: RefsRun) {
  return ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (command._tag !== 'StandardCommand') return yield* Effect.die('a piped command')
      const name = command.command
      const answer = yield* Effect.tryPromise({
        try: () => run(name, command.args.map(String), GH_TIMEOUT_MS),
        catch: (cause) =>
          PlatformError.systemError({
            _tag: (cause as { code?: unknown })?.code === 'ENOENT' ? 'NotFound' : 'Unknown',
            module: 'ChildProcess',
            method: 'spawn',
            pathOrDescriptor: name,
            description: cause instanceof Error ? cause.message : String(cause),
          }),
      })
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(0),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(answer.exitCode)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: Stream.make(encode(answer.stdout)),
        stderr: Stream.make(encode(answer.stderr)),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      })
    }),
  )
}
