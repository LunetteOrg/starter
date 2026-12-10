// One test command on the machine: `sh -c` in a process group of its own, which its timeout or an
// interrupt stops with SIGKILL.

import type * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Stream from 'effect/Stream'
import { start } from '../../platform/process.ts'

export interface TestRun {
  // null when the run did not end on its own (its timeout).
  code: number | null
  // stdout and stderr, as they came.
  output: string
  timedOut: boolean
}

// The environment tests start in: the one lntt runs in, less what makes a nested
// `node --test` act as a child of the one that runs lntt.
export function testEnv(base: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, FORCE_COLOR: '0', NO_COLOR: '1' }
  for (const name of Object.keys(env)) if (name.startsWith('NODE_TEST')) delete env[name]
  return env
}

// A command through the spawner, `sh -c`, in a process group of its own: its timeout interrupts
// it, and the spawner sends SIGKILL to the group, so nothing it started outlives it.
export const runShell = (
  command: string,
  cwd: string,
  timeout: Duration.Duration,
  env: Record<string, string | undefined>,
) =>
  Effect.gen(function* () {
    const run = Effect.scoped(
      Effect.gen(function* () {
        const child = yield* start('sh', ['-c', command], {
          cwd,
          env: testEnv(env),
          extendEnv: false,
          stdin: 'ignore',
          killSignal: 'SIGKILL',
        })
        const [output, code] = yield* Effect.all([Stream.mkString(Stream.decodeText(child.all)), child.exitCode], {
          concurrency: 'unbounded',
        })
        return { code: Number(code), output, timedOut: false } satisfies TestRun
      }),
    )
    const ended = yield* Effect.timeoutOption(run, timeout)
    return ended._tag === 'Some' ? ended.value : ({ code: null, output: '', timedOut: true } satisfies TestRun)
  }).pipe(
    // A shell that cannot start is a command that did not pass.
    Effect.catchTag('PlatformError', (error) => Effect.succeed({ code: 127, output: error.message, timedOut: false })),
  )
