import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { ChildProcessSpawner } from 'effect/process'
import * as Stdio from 'effect/Stdio'
import * as Terminal from 'effect/Terminal'
import * as TestConsole from 'effect/testing/TestConsole'
import { ProjectConfig } from '../../config/load.ts'
import { BoardStoreMemory } from '../adapters/memory.ts'
import type { BoardState } from '../domain/plan.ts'
import type { ProjectIssue } from '../domain/ready.ts'
import { BoardLayer, board } from './board.ts'

// lntt board's Command over Command.runWith: which use case its arguments run, and in which mode,
// on a board in memory given through BoardLayer; a usage error is a CliError, and a failure of the
// board is labelled with its command. What the use cases do is in ../app/.

// What effect/cli asks of the machine to parse and print, none of it reached by these commands.
const CliTest = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Stdio.layerTest({}),
  Layer.succeed(Terminal.Terminal)(
    Terminal.make({
      columns: Effect.succeed(80),
      rows: Effect.succeed(24),
      size: Effect.die('unused'),
      readInput: Effect.die('unused'),
      readLine: Effect.die('unused'),
      display: () => Effect.void,
    }),
  ),
  Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(ChildProcessSpawner.make(() => Effect.die('unused'))),
)

const STATE: BoardState = {
  projectId: 'PVT_1',
  url: 'https://github.com/orgs/DemoOrg/projects/1',
  owner: 'DemoOrg',
  ownerId: 'O_1',
  fields: [],
  issueTypes: [],
  viewsComplete: true,
  views: [],
}

const CONFIG = {
  board: {
    github: { project: { owner: 'DemoOrg', number: 1 } },
    fields: { status: { name: 'Status', type: 'singleSelect', options: ['Todo', 'Ready'] } },
  },
}

// An issue at the first status that meets every criterion of CONFIG.
const ELIGIBLE: ProjectIssue = {
  number: 7,
  title: 'a task',
  type: 'Task',
  parent: null,
  openSubIssues: 0,
  blockers: [],
  moreBlockers: false,
  moreFields: false,
  fields: [],
  verdict: { kind: 'eligible' },
  target: { project: 'PVT_1', item: 'I_7', field: 'F_status', option: 'o_ready' },
}

// `lntt board <args>` on a board in memory: the error it ends with, stdout and stderr.
const lntt = (...args: string[]) => lnttWith(CONFIG, ...args)

// The same, on a configuration of its own.
const lnttWith = (config: Record<string, unknown>, ...args: string[]) => {
  const memory = BoardStoreMemory({ state: STATE, repository: 'o/r', atFirstStatus: [ELIGIBLE] })
  const layer = Layer.mergeAll(
    memory.layer,
    Layer.succeed(ProjectConfig)(ProjectConfig.of({ data: Effect.succeed(config) })),
  )
  return Effect.gen(function* () {
    const exit = yield* Effect.flip(Command.runWith(board, { version: 'test' })(args)).pipe(Effect.option)
    return {
      error: exit._tag === 'Some' ? exit.value : null,
      out: (yield* TestConsole.logLines).join('\n'),
      err: (yield* TestConsole.errorLines).join('\n'),
      board: memory.board,
    }
  }).pipe(
    Effect.provideService(BoardLayer, layer),
    Effect.provide(Layer.mergeAll(CliTest, Layer.fresh(TestConsole.layer))),
  )
}

describe('lntt board', () => {
  it.effect('sync is a dry run by default: it reads the board and writes nothing', () =>
    Effect.gen(function* () {
      const r = yield* lntt('sync')
      assert.strictEqual(r.error, null)
      assert.match(r.out, /DemoOrg project 1, dry run/)
      assert.deepStrictEqual(r.board.applied, [])
    }),
  )

  it.effect('sync --apply writes the plan; sync --check fails when the board differs, labelled with its command', () =>
    Effect.gen(function* () {
      const apply = yield* lntt('sync', '--apply')
      assert.strictEqual(apply.error, null)
      assert.deepStrictEqual(
        apply.board.applied.map((s) => s.kind),
        ['createField'],
      )
      const check = yield* lntt('sync', '--check')
      assert.ok(check.error !== null && !CliError.isCliError(check.error))
      assert.match(
        (check.error as { message: string }).message,
        /^lntt board sync: the board differs from the configuration: 1 changes, 0 by hand$/,
      )
    }),
  )

  it.effect('ready lists the issues at the first status; ready --apply moves the eligible ones', () =>
    Effect.gen(function* () {
      const r = yield* lntt('ready')
      assert.strictEqual(r.error, null)
      assert.match(r.out, /DemoOrg project 1, o\/r, dry run/)
      assert.deepStrictEqual(r.board.asked, ['repository', 'atFirstStatus'])
      assert.deepStrictEqual(r.board.moved, [])
      const apply = yield* lntt('ready', '--apply')
      assert.strictEqual(apply.error, null)
      assert.deepStrictEqual(
        apply.board.moved.map((t) => t.item),
        ['I_7'],
      )
    }),
  )

  it.effect("a failure of ready is labelled with ready's command", () =>
    Effect.gen(function* () {
      const r = yield* lnttWith({ board: { github: CONFIG.board.github } }, 'ready')
      assert.ok(r.error !== null && !CliError.isCliError(r.error))
      assert.match((r.error as { message: string }).message, /^lntt board ready: nothing to check/)
    }),
  )

  it.effect(
    'a usage error is a CliError, the board untouched: an unknown subcommand or flag, --apply with --check',
    () =>
      Effect.gen(function* () {
        for (const args of [['pull'], ['sync', '--force'], ['sync', '--check', '--apply'], ['ready', '--check']]) {
          const r = yield* lntt(...args)
          assert.ok(CliError.isCliError(r.error), args.join(' '))
          assert.deepStrictEqual(r.board.asked, [], args.join(' '))
        }
        const both = yield* lntt('sync', '--check', '--apply')
        assert.match(both.err, /--apply and --check do not go together/)
      }),
  )

  it.effect('with no subcommand, the help and a CliError', () =>
    Effect.gen(function* () {
      const r = yield* lntt()
      assert.ok(CliError.isCliError(r.error))
      assert.match(r.out, /SUBCOMMANDS\n {2}sync/)
    }),
  )
})
