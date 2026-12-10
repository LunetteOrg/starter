import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { CliTest } from '../../testing/cli.ts'
import {
  CiFilesMemory,
  CiLockFilesMemory,
  CiProcessesMemory,
  CircleCiMemory,
  CommandsMemory,
  LocalCommitMemory,
  MachineMemory,
  SignalsMemory,
} from '../adapters/memory.ts'
import type { EventName } from '../domain/event.ts'
import { ci } from './ci.ts'
import { LocalLayer } from './local.ts'

const CI = `
on: [pull_request, push]
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - run: lint
  test:
    runs-on: ubuntu-latest
    steps:
      - run: test
      - run: publish
        env:
          TOKEN: \${{ secrets.TOKEN }}
`

// `lntt ci <args>` in a repository with CI above, where the commands `failing` exit 1: its exit
// code (2 a usage error, 1 another failure), what it printed, with the failure's message as
// src/main.ts prints it, the commands it ran and the locks they found, the events whose base it
// asked for.
const lntt = (args: string[], options: { failing?: string[]; dirty?: boolean } = {}) => {
  const locks = CiLockFilesMemory()
  const ran: { command: string; locks: number }[] = []
  const events: EventName[] = []
  const commands = CommandsMemory((argv) => {
    const command = argv.at(-1) as string
    ran.push({ command, locks: locks.files.size })
    return { code: options.failing?.includes(command) ? 1 : 0 }
  })
  const layer = Layer.mergeAll(
    LocalCommitMemory({
      uncommitted: Effect.succeed(options.dirty ? ' M dirty' : ''),
      base: (event) =>
        Effect.sync(() => {
          events.push(event)
          return { branch: 'main', ref: 'origin/main', warning: null }
        }),
    }),
    CiFilesMemory({ '/repo/.github/workflows/ci.yml': CI }),
    CircleCiMemory(() => ({ config: {} })),
    commands.layer,
    MachineMemory(),
    locks.layer,
    CiProcessesMemory({ self: 1000, running: new Set() }),
    SignalsMemory,
    ProjectConfigMemory({ data: {} }).layer,
  )
  return Effect.gen(function* () {
    const failure = yield* Effect.flip(Command.runWith(ci, { version: 'test' })(args)).pipe(Effect.option)
    const error = failure._tag === 'Some' ? failure.value : null
    const usage = error !== null && CliError.isCliError(error)
    return {
      code: error === null ? 0 : usage ? 2 : 1,
      out: (yield* TestConsole.logLines).join('\n'),
      err: [...(yield* TestConsole.errorLines), ...(error === null || usage ? [] : [error.message])].join('\n'),
      ran,
      events,
    }
  }).pipe(
    Effect.provideService(LocalLayer, layer),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}

describe('lntt ci local: its flags and its exit code', () => {
  it.effect('by default a pull request, every job, with the lock; green exits 0', () =>
    Effect.gen(function* () {
      const run = yield* lntt(['local'])
      assert.deepStrictEqual([run.code, run.err], [0, ''])
      assert.match(run.out, /pull request feat\/x → main/)
      assert.deepStrictEqual(run.ran, [
        { command: 'lint', locks: 1 },
        { command: 'test', locks: 1 },
      ])
      assert.deepStrictEqual(run.events, ['pull_request'])
    }),
  )

  it.effect('a red CI exits 1, and its report says it all; --strict makes a step not run red', () =>
    Effect.gen(function* () {
      const red = yield* lntt(['local'], { failing: ['lint'] })
      assert.deepStrictEqual([red.code, red.err], [1, ''])
      assert.match(red.out, /✖ ci\.yml\/lint/)
      assert.strictEqual((yield* lntt(['local', '--strict'])).code, 1)
    }),
  )

  it.effect('--event, --base, --job, --list and --no-lock reach the run', () =>
    Effect.gen(function* () {
      const listed = yield* lntt(['local', '--event', 'push', '--base', 'next', '--list'])
      assert.match(listed.out, /push .*next/)
      assert.deepStrictEqual([listed.ran, listed.events], [[], []])
      assert.deepStrictEqual((yield* lntt(['local', '--event', 'push'])).events, ['push'])
      const one = yield* lntt(['local', '--job', 'ci.yml/lint', '--no-lock'])
      assert.deepStrictEqual(one.ran, [{ command: 'lint', locks: 0 }])
      const both = yield* lntt(['local', '--job', 'ci.yml/lint', '--job', 'ci.yml/test'])
      assert.deepStrictEqual(
        both.ran.map(({ command }) => command),
        ['lint', 'test'],
      )
    }),
  )

  it.effect('a run that cannot start is `lntt ci: <message>`, exit 1', () =>
    Effect.gen(function* () {
      const run = yield* lntt(['local'], { dirty: true })
      assert.strictEqual(run.code, 1)
      assert.match(run.err, /^lntt ci: the working tree has uncommitted changes/)
    }),
  )

  it.effect('a job the configuration does not have is a usage error, said once with the jobs there are', () =>
    Effect.gen(function* () {
      const run = yield* lntt(['local', '--job', 'nope'])
      assert.deepStrictEqual([run.code, run.err], [2, 'lntt ci: no job nope (ci.yml/lint, ci.yml/test)'])
    }),
  )

  it.effect('an unknown event, flag or argument is a usage error, and nothing runs', () =>
    Effect.gen(function* () {
      for (const args of [
        ['--event', 'release'],
        ['--no-list'],
        ['--lock'],
        ['--nope'],
        ['extra'],
        ['--base', 'a', '--base', 'b'],
      ]) {
        const run = yield* lntt(['local', ...args])
        assert.deepStrictEqual([run.code, run.ran], [2, []], args.join(' '))
      }
    }),
  )
})
