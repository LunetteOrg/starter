import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ConfigInvalid, ProjectConfig } from '../../config/load.ts'
import { type BoardMemoryStart, BoardStoreMemory } from '../adapters/memory.ts'
import { type BoardState, removalKey } from '../domain/plan.ts'
import { syncBoard } from './sync.ts'

// lntt board sync's use case over a board in memory (../adapters/memory.ts): what it prints, the
// failure it ends with, and the board that results. GitHub's own behaviour (pages, an organization
// that does not resolve, the pause between writes) is the GitHub adapter's, in
// ../adapters/github.spec.ts.

// biome-ignore lint/suspicious/noExplicitAny: a configuration as untyped as the file it is read from
type Json = Record<string, any>

const CONFIG = () => ({
  board: {
    github: { project: { owner: 'DemoOrg', ownerType: 'organization', number: 1, title: 'Demo' } } as Json,
    issueTypes: { parents: ['Feature', 'Debt'], children: ['Task'], descriptions: { Debt: 'A debt to pay back' } },
    fields: {
      status: { name: 'Status', type: 'singleSelect', options: ['Todo', 'Ready', 'Done'] },
      horizon: {
        name: 'Horizon',
        type: 'singleSelect',
        options: ['Now', 'Next'],
        on: 'parents',
        colors: { Now: 'GREEN', Next: 'BLUE' },
      },
    },
  } as Json,
})

const STATE = (): BoardState => ({
  projectId: 'PVT_1',
  url: 'https://github.com/orgs/DemoOrg/projects/1',
  owner: 'DemoOrg',
  ownerId: 'O_1',
  fields: [
    {
      id: 'F_status',
      databaseId: 21,
      name: 'Status',
      dataType: 'SINGLE_SELECT',
      options: [
        { id: 's1', name: 'Todo', color: 'GREEN', description: 'Not started' },
        { id: 's3', name: 'Done', color: 'PURPLE', description: 'Completed' },
        { id: 's9', name: 'Archived', color: 'GRAY', description: '' },
      ],
    },
  ],
  issueTypes: [
    { id: 'T_feature', name: 'Feature', description: null },
    { id: 'T_task', name: 'task', description: null },
    { id: 'T_chore', name: 'Chore', description: null },
  ],
  viewsComplete: true,
  views: [],
})

// What the board holds of the values a removal would take away: two items at Archived, four
// issues of type Chore.
const HOLDERS = new Map([
  [removalKey({ field: 'Status', option: 'Archived' }), 2],
  [removalKey({ type: 'Chore' }), 4],
])

// A board in memory and the project's configuration; `refused`: what the loader says of a
// configuration that does not validate.
function project(start: Partial<BoardMemoryStart> = {}) {
  const config = { data: CONFIG() as Json, refused: null as string | null }
  const { board, layer } = BoardStoreMemory({ state: STATE(), holders: HOLDERS, ...start })
  const configLayer = Layer.succeed(ProjectConfig)(
    ProjectConfig.of({
      data: Effect.suspend(() =>
        config.refused === null
          ? Effect.succeed(config.data)
          : Effect.fail(new ConfigInvalid({ message: config.refused })),
      ),
    }),
  )
  // One run: the failure it ends with (null on success), stdout and stderr.
  const sync = (mode: 'dry run' | 'apply' | 'check' = 'dry run') =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(syncBoard(mode))
      const out = `${(yield* TestConsole.logLines).join('\n')}\n`
      const failure = Exit.isFailure(exit) ? Exit.findErrorOption(exit) : null
      return { failed: failure && failure._tag === 'Some' ? failure.value.message : null, out }
    }).pipe(Effect.provide(Layer.mergeAll(layer, configLayer, Layer.fresh(TestConsole.layer))))
  return { board, config, sync }
}

describe('syncBoard', () => {
  it.effect('a dry run prints the plan, writes nothing, and says how to apply it', () =>
    Effect.gen(function* () {
      const p = project()
      const r = yield* p.sync()
      assert.strictEqual(r.failed, null)
      assert.deepStrictEqual(p.board.asked, ['read', 'countHolders'])
      assert.match(r.out, /DemoOrg project 1 \(Demo\), dry run/)
      assert.match(r.out, /update options of Status: add "Ready"/)
      assert.match(r.out, /create field Horizon \(single select\): Now GREEN, Next BLUE/)
      assert.match(r.out, /rename issue type "task" → "Task"/)
      assert.match(r.out, /create issue type Debt: A debt to pay back/)
      assert.match(r.out, /by hand, in GitHub's UI:\n {2}.*Archived/)
      assert.match(r.out, /run with --apply/)
    }),
  )

  it.effect('apply writes each step, keeps the ids of the existing options, and reads the board back', () =>
    Effect.gen(function* () {
      const p = project()
      const r = yield* p.sync('apply')
      assert.strictEqual(r.failed, null)
      assert.deepStrictEqual(
        p.board.applied.map((s) => s.kind),
        ['updateOptions', 'createField', 'createIssueType', 'renameIssueType'],
      )
      assert.deepStrictEqual(p.board.asked.filter((a) => a === 'read').length, 2, 'read, then read back')
      const status = p.board.state.fields.find((f) => f.name === 'Status')
      assert.deepStrictEqual(
        status?.options?.map((o) => [o.id.startsWith('s') ? o.id : 'new', o.name, o.color]),
        [
          ['s1', 'Todo', 'GREEN'],
          ['new', 'Ready', 'GRAY'],
          ['s3', 'Done', 'PURPLE'],
          ['s9', 'Archived', 'GRAY'],
        ],
      )
      assert.deepStrictEqual(
        p.board.state.fields.find((f) => f.name === 'Horizon')?.options?.map((o) => [o.name, o.color]),
        [
          ['Now', 'GREEN'],
          ['Next', 'BLUE'],
        ],
      )
      assert.ok(p.board.state.issueTypes?.some((t) => t.name === 'Debt' && t.description === 'A debt to pay back'))
      assert.ok(
        p.board.state.issueTypes?.some((t) => t.id === 'T_task' && t.name === 'Task'),
        'renamed, same id',
      )
      assert.match(r.out, /applied 4 changes/)
      assert.match(r.out, /Archived/, 'what is left to the UI is still listed')
    }),
  )

  it.effect('idempotent: once applied, a second run has nothing to change and writes nothing', () =>
    Effect.gen(function* () {
      const p = project()
      assert.strictEqual((yield* p.sync('apply')).failed, null)
      const applied = p.board.applied.length
      const r = yield* p.sync('apply')
      assert.strictEqual(r.failed, null)
      assert.strictEqual(p.board.applied.length, applied)
      assert.match(r.out, /nothing to change/)
    }),
  )

  it.effect('a write the board refuses stops the run, with what was applied before it and what is left', () =>
    Effect.gen(function* () {
      const p = project({
        refuse: (asked) =>
          'kind' in asked && asked.kind === 'createIssueType' ? 'Resource not accessible' : undefined,
      })
      const r = yield* p.sync('apply')
      assert.match(r.failed ?? '', /^create issue type Debt: A debt to pay back: Resource not accessible\n/)
      assert.match(r.failed ?? '', /applied 2 changes before it/)
      assert.match(r.out, /Archived/)
    }),
  )

  it.effect('a change that does not show on the read-back fails, naming it', () =>
    Effect.gen(function* () {
      const p = project({ lag: (asked) => 'kind' in asked && asked.kind === 'createIssueType' })
      const r = yield* p.sync('apply')
      assert.match(r.failed ?? '', /^still differs after --apply:\n {2}create issue type Debt/)
      assert.match(r.failed ?? '', /run it again before changing anything/)
    }),
  )

  it.effect("a user's Project: its board has no issue types, and the configured ones are left to the person", () =>
    Effect.gen(function* () {
      const p = project({ state: { ...STATE(), ownerId: null, issueTypes: null } })
      const r = yield* p.sync()
      assert.strictEqual(r.failed, null)
      assert.notMatch(r.out, /create issue type/)
      assert.match(r.out, /owned by a user/)
    }),
  )

  it.effect("a board that cannot be read: the failure says so, with the store's message", () =>
    Effect.gen(function* () {
      const r = yield* project({ unreadable: 'no Project 1 of DemoOrg' }).sync()
      assert.strictEqual(r.failed, 'reading the board: no Project 1 of DemoOrg')
    }),
  )

  it.effect('what is left to the UI says why, how many items or issues it touches, where to go and what to do', () =>
    Effect.gen(function* () {
      const r = yield* project().sync()
      assert.match(r.out, /Status: the option "Archived"[^\n]*2 items have it/)
      assert.match(r.out, /https:\/\/github\.com\/orgs\/DemoOrg\/projects\/1\/settings\/fields\/21/)
      assert.match(r.out, /Status:"Archived"/)
      assert.match(r.out, /the issue type Chore[^\n]*4 issues have it/)
      assert.match(r.out, /https:\/\/github\.com\/organizations\/DemoOrg\/settings\/issue-types/)
    }),
  )

  it.effect('check fails when the board differs, a removal left to the UI included, and writes nothing', () =>
    Effect.gen(function* () {
      const p = project()
      const r = yield* p.sync('check')
      assert.strictEqual(r.failed, 'the board differs from the configuration: 4 changes, 2 by hand')
      assert.match(r.out, /create field Horizon/)
      assert.deepStrictEqual(p.board.applied, [])
      assert.strictEqual((yield* p.sync('apply')).failed, null)
      const left = yield* p.sync('check')
      assert.strictEqual(left.failed, 'the board differs from the configuration: 0 changes, 2 by hand')
      assert.match(left.out, /nothing to change/)
    }),
  )

  it.effect('check succeeds once the board is as the configuration declares it', () =>
    Effect.gen(function* () {
      const p = project()
      assert.strictEqual((yield* p.sync('apply')).failed, null)
      const s = p.board.state
      const status = s.fields[0]
      if (status?.options) status.options = status.options.filter((o) => o.name !== 'Archived')
      s.issueTypes = (s.issueTypes ?? []).filter((t) => t.name !== 'Chore')
      const r = yield* p.sync('check')
      assert.strictEqual(r.failed, null)
      assert.match(r.out, /nothing to change/)
    }),
  )

  it.effect('no board section: it fails, and the board is not read', () =>
    Effect.gen(function* () {
      const p = project()
      p.config.data = {}
      const r = yield* p.sync()
      assert.match(r.failed ?? '', /no board/)
      assert.deepStrictEqual(p.board.asked, [])
    }),
  )

  it.effect('a configuration the loader refuses: the failure is its message', () =>
    Effect.gen(function* () {
      const p = project()
      p.config.refused = '.agents/config.jsonc: board.fields must be an object'
      const r = yield* p.sync()
      assert.strictEqual(r.failed, '.agents/config.jsonc: board.fields must be an object')
    }),
  )
})

describe('syncBoard: views', () => {
  it.effect('a missing one is created with its filter and fields, and its grouping is left to the UI', () =>
    Effect.gen(function* () {
      const p = project()
      p.config.data.board.github.views = [
        { name: 'Open', layout: 'table', filter: 'is:open', fields: ['Status'], groupBy: 'Status' },
      ]
      assert.match((yield* p.sync()).out, /create view Open \(TABLE_LAYOUT\): filter "is:open", fields Status/)
      const r = yield* p.sync('apply')
      assert.strictEqual(r.failed, null)
      const open = p.board.state.views[0]
      assert.deepStrictEqual([open?.name, open?.filter, open?.fields], ['Open', 'is:open', ['Status']])
      assert.match(
        r.out,
        /the view Open groups by \(none\), board\.github\.views says Status[^\n]*\n {4}https:\/\/github\.com\/orgs\/DemoOrg\/projects\/1\/views\/1/,
      )
      assert.match((yield* p.sync('check')).failed ?? '', /0 changes, 3 by hand/, 'the grouping is still a difference')
    }),
  )

  it.effect('a view naming a field the same run creates is created with it', () =>
    Effect.gen(function* () {
      const p = project()
      p.config.data.board.github.views = [{ name: 'Plan', layout: 'table', fields: ['Status', 'Horizon'] }]
      assert.strictEqual((yield* p.sync('apply')).failed, null)
      assert.deepStrictEqual(p.board.state.views.find((v) => v.name === 'Plan')?.fields, ['Status', 'Horizon'])
    }),
  )

  it.effect('a board whose views were not read whole stops the run only when the configuration declares views', () =>
    Effect.gen(function* () {
      const p = project({ state: { ...STATE(), viewsComplete: false } })
      assert.strictEqual((yield* p.sync()).failed, null)
      p.config.data.board.github.views = [{ name: 'Old', layout: 'table' }]
      const r = yield* p.sync()
      assert.match(r.failed ?? '', /^reading the board: the Project has more than 50 views/)
    }),
  )
})
