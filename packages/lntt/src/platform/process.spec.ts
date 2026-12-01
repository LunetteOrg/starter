import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as PlatformError from 'effect/PlatformError'
import { type ChildProcess, ChildProcessSpawner } from 'effect/process'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import { WorkingDir } from '../ports/working-dir.ts'
import { run, start, which } from './process.ts'

const encode = (text: string) => new TextEncoder().encode(text)
const decode = (stream: Stream.Stream<Uint8Array>) => Stream.mkString(Stream.decodeText(stream))

// A spawner in memory: each command as it was started (its options included), what it read on its
// stdin, and its answer by its name.
function processes(
  answer: (command: string, args: string[]) => { out?: string; err?: string; code?: number } | 'missing',
) {
  const started: { command: string; args: string[]; options: ChildProcess.CommandOptions; stdin?: string }[] = []
  const spawn = (command: ChildProcess.Command) =>
    Effect.gen(function* () {
      if (command._tag !== 'StandardCommand') return yield* Effect.die('a piped command')
      const args = command.args.map(String)
      const entry: (typeof started)[number] = { command: command.command, args, options: command.options }
      started.push(entry)
      const stdin = command.options.stdin
      if (stdin !== undefined && typeof stdin === 'object' && Stream.isStream(stdin))
        entry.stdin = yield* decode(stdin as Stream.Stream<Uint8Array>)
      const said = answer(command.command, args)
      if (said === 'missing')
        return yield* PlatformError.systemError({
          _tag: 'NotFound',
          module: 'ChildProcess',
          method: 'spawn',
          pathOrDescriptor: command.command,
        })
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(said.code ?? 0)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: Stream.make(encode(said.out ?? '')),
        stderr: Stream.make(encode(said.err ?? '')),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      })
    })
  return { started, layer: Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(ChildProcessSpawner.make(spawn)) }
}

describe('a process, started in one place', () => {
  it.effect('starts in the WorkingDir, unless its options name another directory', () => {
    const p = processes(() => ({}))
    return Effect.gen(function* () {
      yield* Effect.scoped(start('true', []))
      yield* Effect.scoped(start('true', [], { cwd: '/elsewhere' }))
      yield* Effect.scoped(start('true', [])).pipe(Effect.provideService(WorkingDir, '/work'))
      assert.deepStrictEqual(
        p.started.map((s) => s.options.cwd),
        [process.cwd(), '/elsewhere', '/work'],
      )
    }).pipe(Effect.provide(p.layer))
  })

  it.effect('run: stdout without its trailing newline, stderr trimmed, the exit code; the input on stdin', () => {
    const p = processes(() => ({ out: 'line\n\n', err: '  warned \n', code: 3 }))
    return Effect.gen(function* () {
      const ran = yield* run('tool', ['a', 'b'], { input: 'given', env: { X: '1' }, cwd: '/there' })
      assert.deepStrictEqual(ran, { out: 'line', err: 'warned', code: 3 })
      const [only] = p.started
      assert.strictEqual(only?.stdin, 'given')
      assert.deepStrictEqual(only?.options.env, { X: '1' })
      assert.strictEqual(only?.options.extendEnv, true, 'the env is added to the inherited one')
      assert.strictEqual(only?.options.cwd, '/there')
      yield* run('tool', [])
      assert.strictEqual(p.started[1]?.options.stdin, 'ignore', 'no input: stdin ignored')
      assert.strictEqual(p.started[1]?.options.env, undefined, 'no env: the inherited one alone')
    }).pipe(Effect.provide(p.layer))
  })

  it.effect('run: a command that cannot start is the spawner’s PlatformError', () => {
    const p = processes(() => 'missing')
    return Effect.gen(function* () {
      const error = yield* Effect.flip(run('nowhere', []))
      assert.strictEqual(error._tag, 'PlatformError')
      assert.strictEqual(error.reason._tag, 'NotFound')
    }).pipe(Effect.provide(p.layer))
  })

  it.effect('which: the shell’s `command -v`, the name as an argument, never inside the script', () => {
    const p = processes((_, args) => ({ code: args[2] === 'here' ? 0 : 1 }))
    return Effect.gen(function* () {
      assert.strictEqual(yield* which('here'), true)
      assert.strictEqual(yield* which('gone; rm -rf /'), false)
      assert.deepStrictEqual(
        p.started.map((s) => [s.command, ...s.args]),
        [
          ['sh', '-c', 'command -v "$0"', 'here'],
          ['sh', '-c', 'command -v "$0"', 'gone; rm -rf /'],
        ],
      )
    }).pipe(Effect.provide(p.layer))
  })

  it.effect('which: a shell that cannot start finds nothing', () => {
    const p = processes(() => 'missing')
    return Effect.map(which('any'), (found) => assert.strictEqual(found, false)).pipe(Effect.provide(p.layer))
  })
})
