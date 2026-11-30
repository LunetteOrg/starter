import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ConfigInvalid, ProjectConfig } from '../../config/load.ts'
import { type BoardMemoryStart, BoardStoreMemory } from '../adapters/memory.ts'
import type { BoardState } from '../domain/plan.ts'
import { assess, type ProjectIssue, type ReadyFacts, readyRules } from '../domain/ready.ts'
import { assessReady } from './ready.ts'

// lntt board ready's use case over a board in memory (../adapters/memory.ts). Which issues GitHub
// lists at the first status, page by page and for one repository, is the GitHub adapter's, in
// ../adapters/github.spec.ts; the verdicts are the domain's (../domain/ready.spec.ts).

// biome-ignore lint/suspicious/noExplicitAny: a configuration as untyped as the file it is read from
type Json = Record<string, any>

const BOARD = () => ({
  github: { project: { owner: 'DemoOrg', number: 1, title: 'Demo' } },
  issueTypes: { parents: ['Feature'], children: ['Task', 'Bug'], standalone: ['Bug'] },
  subIssues: true,
  blockedBy: true,
  fields: {
    status: { name: 'Status', type: 'singleSelect', options: ['Todo', 'Ready', 'Done'] } as Json,
    priority: { name: 'Priority', type: 'singleSelect', options: ['P0'] },
    size: { name: 'Size', type: 'singleSelect', options: ['S'] },
  } as Json,
})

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

// An issue at the first status, its verdict given by the domain's rules.
const issue = (number: number, over: Partial<ReadyFacts> = {}): ProjectIssue => {
  const rules = readyRules({ board: BOARD() })
  assert.ok(rules)
  const facts: ReadyFacts = {
    number,
    title: `issue ${number}`,
    type: 'Task',
    parent: 1,
    openSubIssues: 0,
    blockers: [],
    moreBlockers: false,
    moreFields: false,
    fields: ['Priority', 'Size'],
    ...over,
  }
  return {
    ...facts,
    verdict: assess(rules, facts, 'o/r'),
    target: { project: 'PVT_1', item: `I_${number}`, field: 'F_status', option: 'o_ready' },
  }
}

const ISSUES = () => [
  issue(10),
  issue(11, { blockers: [{ number: 10, repo: 'o/r', open: true }] }),
  issue(12, { fields: ['Priority'] }),
  issue(13, { type: 'Feature', parent: null, openSubIssues: 2 }),
]

function project(start: Partial<BoardMemoryStart> = {}) {
  const config = { data: { board: BOARD() } as Json, refused: null as string | null }
  const { board, layer } = BoardStoreMemory({ state: STATE, atFirstStatus: ISSUES(), repository: 'o/r', ...start })
  const configLayer = Layer.succeed(ProjectConfig)(
    ProjectConfig.of({
      data: Effect.suspend(() =>
        config.refused === null
          ? Effect.succeed(config.data)
          : Effect.fail(new ConfigInvalid({ message: config.refused })),
      ),
    }),
  )
  // One run: the failure it ends with (null on success) and stdout.
  const ready = (apply = false) =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(assessReady(apply))
      const out = `${(yield* TestConsole.logLines).join('\n')}\n`
      const failure = Exit.isFailure(exit) ? Exit.findErrorOption(exit) : null
      return { failed: failure && failure._tag === 'Some' ? failure.value.message : null, out }
    }).pipe(Effect.provide(Layer.mergeAll(layer, configLayer, Layer.fresh(TestConsole.layer))))
  return { board, config, ready }
}

describe('assessReady', () => {
  it.effect('lists the issues at the first status, what is missing for the others, and moves nothing', () =>
    Effect.gen(function* () {
      const p = project()
      const r = yield* p.ready()
      assert.strictEqual(r.failed, null)
      assert.match(r.out, /DemoOrg project 1 \(Demo\), o\/r, dry run/)
      assert.match(r.out, /Ready-eligible:\n {4}#10 issue 10\n/)
      assert.match(r.out, /#11 issue 11: missing open blocker #10/)
      assert.match(r.out, /#12 issue 12: missing Size/)
      assert.match(r.out, /#13 issue 13: holds 2 open sub-issues/)
      assert.match(r.out, /run with --apply to move these to Ready/)
      assert.deepStrictEqual(p.board.moved, [])
    }),
  )

  it.effect('apply moves only the eligible ones, then reads the board back', () =>
    Effect.gen(function* () {
      const p = project()
      const r = yield* p.ready(true)
      assert.strictEqual(r.failed, null)
      assert.deepStrictEqual(
        p.board.moved.map((t) => t.item),
        ['I_10'],
      )
      assert.deepStrictEqual(p.board.asked.filter((a) => a === 'atFirstStatus').length, 2)
      assert.match(r.out, /moved 1 issue to Ready/)
    }),
  )

  it.effect('the ready status of the configuration names the option it moves to', () =>
    Effect.gen(function* () {
      const p = project({ atFirstStatus: [issue(20)] })
      p.config.data.board.fields.status = {
        name: 'Stato',
        type: 'singleSelect',
        options: ['Nuova', 'Pronta'],
        ready: 'Pronta',
      }
      const r = yield* p.ready(true)
      assert.strictEqual(r.failed, null)
      assert.match(r.out, /moved 1 issue to Pronta/)
    }),
  )

  it.effect('a move the board refuses stops the run, saying how many moved before it', () =>
    Effect.gen(function* () {
      const p = project({
        atFirstStatus: [issue(40), issue(41)],
        refuse: (asked) => ('item' in asked && asked.item === 'I_41' ? 'Resource not accessible' : undefined),
      })
      const r = yield* p.ready(true)
      assert.strictEqual(r.failed, '#41: Resource not accessible\nmoved 1 before it')
      assert.deepStrictEqual(
        p.board.moved.map((t) => t.item),
        ['I_40'],
      )
    }),
  )

  it.effect('a move that does not show on the read-back fails, naming the issue', () =>
    Effect.gen(function* () {
      const r = yield* project({ lag: () => true }).ready(true)
      assert.match(r.failed ?? '', /^still at Todo after --apply: #10\n/)
    }),
  )

  it.effect('a repository the store cannot name, a board it cannot read: the failure says which', () =>
    Effect.gen(function* () {
      const noRepo = project()
      delete noRepo.board.repository
      assert.strictEqual((yield* noRepo.ready()).failed, 'reading the repository: no repository')
      const unread = yield* project({ unreadable: 'no Project 1 of DemoOrg' }).ready()
      assert.strictEqual(unread.failed, 'reading the board: no Project 1 of DemoOrg')
    }),
  )

  it.effect('a configuration that does not validate, or one with no check: the failure says why', () =>
    Effect.gen(function* () {
      const bad = project()
      bad.config.refused = '.agents/config.jsonc: board has an unknown key nope'
      assert.match((yield* bad.ready()).failed ?? '', /nope/)
      const none = project()
      none.config.data.board.fields = {}
      assert.match((yield* none.ready()).failed ?? '', /board\.github\.project and board\.fields\.status/)
      assert.deepStrictEqual(none.board.asked, [])
    }),
  )

  it.effect('no issue at the first status says so', () =>
    Effect.gen(function* () {
      const r = yield* project({ atFirstStatus: [] }).ready()
      assert.match(r.out, /no issue at the first status/)
    }),
  )
})
