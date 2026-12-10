import { assert, describe, it } from '@effect/vitest'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import { type ChildProcess, ChildProcessSpawner } from 'effect/process'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import { memorySpawner, pathAsk } from '../../testing/spawner.ts'
import { Commands, type StepCommand } from '../ports/commands.ts'
import { CommandsProcess } from './commands-process.ts'

const systemError = (tag: 'NotFound' | 'Unknown', method: string) =>
  PlatformError.systemError({ _tag: tag, module: 'ChildProcess', method })

// A spawner whose child has pid 42 and ends as `exitCode` says, with the options it was given.
function spawner(exitCode: Effect.Effect<number, PlatformError.PlatformError> | 'missing') {
  const asked: ChildProcess.StandardCommand[] = []
  const child = { letGo: false }
  const layer = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
    ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        if (command._tag !== 'StandardCommand') return yield* Effect.die('a piped command')
        asked.push(command)
        if (exitCode === 'missing') return yield* systemError('NotFound', 'spawn')
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(42),
          exitCode: Effect.map(exitCode, ChildProcessSpawner.ExitCode),
          isRunning: Effect.succeed(true),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.empty,
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.sync(() => {
            child.letGo = true
            return Effect.void
          }),
        })
      }),
    ),
  )
  return { asked, child, layer: CommandsProcess.pipe(Layer.provide(layer)) }
}

const command: StepCommand = {
  argv: ['bash', '-c', 'echo one'],
  cwd: '/work',
  env: { CI: 'true' },
  output: 'ignore',
  killAfterMs: 5000,
}

const started = Effect.flatMap(Commands, (commands) => commands.start(command))

describe('CommandsProcess', () => {
  it.effect('a command with the inherited environment, its group stopped by SIGTERM, then SIGKILL', () => {
    const w = spawner(Effect.succeed(3))
    return Effect.gen(function* () {
      const child = yield* started
      assert.deepStrictEqual([child.group, yield* child.exitCode, w.child.letGo], [42, 3, false])
      yield* child.letGo
      assert.strictEqual(w.child.letGo, true)
      const [asked] = w.asked
      assert.deepStrictEqual([asked?.command, asked?.args], ['bash', ['-c', 'echo one']])
      assert.deepStrictEqual(asked?.options, {
        cwd: '/work',
        env: { CI: 'true' },
        extendEnv: true,
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
        killSignal: 'SIGTERM',
        forceKillAfter: Duration.millis(5000),
      })
    }).pipe(Effect.scoped, Effect.provide(w.layer))
  })

  it.effect('a command a signal ended has exit code 128, as a shell reads it', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* (yield* started).exitCode, 128)
    }).pipe(Effect.scoped, Effect.provide(spawner(Effect.fail(systemError('Unknown', 'exitCode'))).layer)),
  )

  it.effect('a command that cannot start is a CommandNotStarted', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* Effect.flip(started))._tag, 'CommandNotStarted')
    }).pipe(Effect.scoped, Effect.provide(spawner('missing').layer)),
  )

  it.effect('a command is on the PATH when the shell finds it', () => {
    const shell = memorySpawner((name, args) => pathAsk(name, args, ['pnpm']) ?? 'missing')
    return Effect.gen(function* () {
      const commands = yield* Commands
      assert.deepStrictEqual([yield* commands.onPath('pnpm'), yield* commands.onPath('act')], [true, false])
    }).pipe(Effect.provide(CommandsProcess.pipe(Layer.provide(shell.layer))))
  })
})
