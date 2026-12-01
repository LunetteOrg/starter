// A process, started in one place (docs/adr/lntt-architecture.md#ports-in-the-domains-terms):
// every adapter that runs a command goes through `start`, `run` or `which`, over Effect's
// ChildProcessSpawner, so a spec gives an in-memory spawner (src/testing/spawner.ts) and the rest
// of lntt never builds a ChildProcess. A process starts in the WorkingDir unless its options name
// another directory.

import * as NodeChildProcessSpawner from '@effect/platform-node-shared/NodeChildProcessSpawner'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'
import * as Stream from 'effect/Stream'
import { WorkingDir } from '../ports/working-dir.ts'
import { FsLive } from './fs.ts'

// Effect's ChildProcessSpawner on Node, which resolves a working directory through the file
// system and the path services.
export const SpawnerLive = NodeChildProcessSpawner.layer.pipe(Layer.provide(FsLive))

// `command` started with `options`, in the current scope: its handle, to read its output as a
// stream, wait for it or let it go. The scope's release stops it (its process group, with the
// options' kill signal).
export const start = Effect.fnUntraced(function* (
  command: string,
  args: readonly string[],
  options: ChildProcess.CommandOptions = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const cwd = options.cwd ?? (yield* WorkingDir)
  return yield* spawner.spawn(ChildProcess.make(command, args, { ...options, cwd }))
})

const text = <E>(stream: Stream.Stream<Uint8Array, E>) => Stream.mkString(Stream.decodeText(stream))

export interface Ran {
  readonly out: string
  readonly err: string
  readonly code: number
}

// A short command run to its end, `input` on its stdin when given, `env` added to the inherited
// environment when given: its stdout without the trailing newline, its stderr trimmed, its exit
// code. A command that cannot start is the spawner's PlatformError.
export const run = (
  command: string,
  args: readonly string[],
  options: { input?: string; env?: Record<string, string>; cwd?: string } = {},
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const child = yield* start(command, args, {
        stdin: options.input === undefined ? 'ignore' : Stream.make(new TextEncoder().encode(options.input)),
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        ...(options.env === undefined ? {} : { env: options.env, extendEnv: true }),
      })
      const [out, err, code] = yield* Effect.all([text(child.stdout), text(child.stderr), child.exitCode], {
        concurrency: 'unbounded',
      })
      return { out: out.trimEnd(), err: err.trim(), code: Number(code) } satisfies Ran
    }),
  )

// Whether `command` is on the PATH, as the shell finds it.
export const which = (command: string) =>
  Effect.scoped(
    Effect.flatMap(
      start('sh', ['-c', 'command -v "$0"', command], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }),
      (child) => child.exitCode,
    ),
  ).pipe(
    Effect.map((code) => code === 0),
    Effect.orElseSucceed(() => false),
  )
