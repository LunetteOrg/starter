import { assert, describe, it } from '@effect/vitest'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import { Gh, GhError } from '../../platform/gh.ts'
import { type BoardState, type BoardStep, removalKey } from '../domain/plan.ts'
import { readyRules } from '../domain/ready.ts'
import { BoardStore } from '../ports/board-store.ts'
import { BoardStoreGitHub, issueOnBoardOf, issueQuery, PAUSE_MS, waitingOf, waitingQuery } from './github.ts'

// One step written through the port, as the store sends it.
const write = (state: BoardState, step: BoardStep) => Effect.flatMap(BoardStore, (store) => store.apply(state, step))

// One step written, with the clock moved past any pause before a write.
const applyStep = (state: BoardState, step: BoardStep) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(write(state, step))
    yield* TestClock.adjust('1 minute')
    return yield* Fiber.join(fiber)
  })

// GitHub's GraphQL API that records each request and answers the field query.
function recorder(answer?: (query: string, variables: Record<string, unknown>) => Record<string, unknown>) {
  const calls: { query: string; variables: Record<string, unknown> }[] = []
  const gh = Gh.memory({
    graphql: (query, variables) =>
      Effect.sync(() => {
        calls.push({ query, variables })
        if (answer) return answer(query, variables)
        if (query.includes('field(name:')) return { node: { field: { id: `F_${variables.name}` } } }
        if (query.includes('createProjectV2View')) return { createProjectV2View: { projectV2View: { id: 'V_new' } } }
        if (query.includes('updateProjectV2View')) return { updateProjectV2View: { projectV2View: { id: 'V_1' } } }
        throw new Error(`unexpected query: ${query}`)
      }),
  })
  return { calls, layer: BoardStoreGitHub().pipe(Layer.provide(gh)) }
}

const live: BoardState = {
  projectId: 'PVT_1',
  url: 'https://github.com/orgs/DemoOrg/projects/1',
  owner: 'DemoOrg',
  ownerId: 'O_1',
  fields: [{ id: 'F_status', databaseId: 2, name: 'Status', dataType: 'SINGLE_SELECT', options: [] }],
  issueTypes: [],
  viewsComplete: true,
  views: [],
}

const visible = (call: { variables: Record<string, unknown> } | undefined) =>
  (call?.variables.input as { configuration?: { visibleFieldIds: string[] } } | undefined)?.configuration
    ?.visibleFieldIds

describe('applyStep: the writes of a view', () => {
  it.effect('a known field is written by the id read before the run, with no query', () => {
    const { calls, layer } = recorder()
    return Effect.gen(function* () {
      yield* applyStep(live, { kind: 'createView', name: 'A', layout: 'TABLE_LAYOUT', fields: ['Status'] })
      yield* applyStep(live, { kind: 'updateView', id: 'V_1', name: 'A', changes: [], input: { fields: ['Status'] } })
      assert.ok(!calls.some((c) => c.query.includes('field(name:')))
      assert.deepStrictEqual(
        calls.map((c) => (c.query.includes('createProjectV2View') ? 'create' : 'update')),
        ['create', 'update'],
      )
      for (const c of calls) assert.deepStrictEqual(visible(c), ['F_status'])
    }).pipe(Effect.provide(layer))
  })

  it.effect('a field the run created is asked of the Project by name, on a create and on an update', () => {
    const { calls, layer } = recorder()
    return Effect.gen(function* () {
      yield* applyStep(live, { kind: 'createView', name: 'A', layout: 'TABLE_LAYOUT', fields: ['Status', 'Size'] })
      assert.strictEqual(calls.filter((c) => c.query.includes('field(name:')).length, 1)
      assert.deepStrictEqual(visible(calls.at(-1)), ['F_status', 'F_Size'])
      calls.length = 0
      yield* applyStep(live, { kind: 'updateView', id: 'V_1', name: 'A', changes: [], input: { fields: ['Size'] } })
      assert.strictEqual(calls.filter((c) => c.query.includes('field(name:')).length, 1)
      assert.deepStrictEqual(visible(calls.at(-1)), ['F_Size'])
    }).pipe(Effect.provide(layer))
  })

  it.effect('a Project that does not answer the field query: a BoardFailed that names the field', () => {
    const { layer } = recorder(() => ({ node: null }))
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        applyStep(live, { kind: 'createView', name: 'A', layout: 'TABLE_LAYOUT', fields: ['Size'] }),
      )
      assert.strictEqual(error._tag, 'BoardFailed')
      assert.match(error.message, /no field Size on the Project/)
    }).pipe(Effect.provide(layer))
  })

  it.effect('a blank filter on a new view takes no second write', () => {
    const { calls, layer } = recorder()
    return Effect.gen(function* () {
      yield* applyStep(live, { kind: 'createView', name: 'A', layout: 'TABLE_LAYOUT', filter: '  ' })
      assert.strictEqual(calls.length, 1, 'the create only')
    }).pipe(Effect.provide(layer))
  })

  it.effect('an issue type is created enabled, gray, on the organization, with its description', () => {
    const { calls, layer } = recorder(() => ({ createIssueType: { issueType: { id: 'T' } } }))
    return Effect.gen(function* () {
      yield* applyStep(live, { kind: 'createIssueType', name: 'Bug', description: 'Something broken' })
      assert.deepStrictEqual(calls[0]?.variables, {
        input: { ownerId: 'O_1', name: 'Bug', isEnabled: true, color: 'GRAY', description: 'Something broken' },
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect('an existing issue type takes the new description, by its id', () => {
    const { calls, layer } = recorder(() => ({ updateIssueType: { issueType: { id: 'T_bug' } } }))
    return Effect.gen(function* () {
      yield* applyStep(live, { kind: 'describeIssueType', id: 'T_bug', name: 'Bug', description: 'Something broken' })
      assert.strictEqual(calls.length, 1)
      assert.match(calls[0]?.query ?? '', /updateIssueType\(/)
      assert.deepStrictEqual(calls[0]?.variables, {
        input: { issueTypeId: 'T_bug', description: 'Something broken' },
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect('a view created with no fields named sends no configuration', () => {
    const { calls, layer } = recorder()
    return Effect.gen(function* () {
      yield* applyStep(live, { kind: 'createView', name: 'A', layout: 'TABLE_LAYOUT' })
      assert.deepStrictEqual(
        calls.map((c) => c.variables),
        [{ input: { projectId: 'PVT_1', name: 'A', layout: 'TABLE_LAYOUT' } }],
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("a user's Project creates no issue type", () => {
    const { calls, layer } = recorder()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(applyStep({ ...live, ownerId: null }, { kind: 'createIssueType', name: 'Bug' }))
      assert.strictEqual(error.message, 'a Project owned by a user has no issue types')
      assert.strictEqual(calls.length, 0)
    }).pipe(Effect.provide(layer))
  })
})

// GitHub's GraphQL API that answers every write and records the time each was sent.
function timed() {
  const sent: { kind: string; at: number }[] = []
  const gh = Gh.memory({
    graphql: (query) =>
      Effect.gen(function* () {
        const kind = /(createProjectV2View|updateProjectV2View|updateProjectV2Field)/.exec(query)?.[1] ?? 'read'
        sent.push({ kind, at: yield* Clock.currentTimeMillis })
        return { createProjectV2View: { projectV2View: { id: 'V_new' } } }
      }),
  })
  return { sent, layer: BoardStoreGitHub().pipe(Layer.provide(gh)) }
}

describe("the pause GitHub's secondary rate limit asks between two writes", () => {
  it.effect('a write waits PAUSE_MS after the one before; the first does not wait', () => {
    const { sent, layer } = timed()
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.gen(function* () {
          yield* write(live, { kind: 'createView', name: 'A', layout: 'TABLE_LAYOUT', filter: 'is:open' })
          yield* write(live, { kind: 'renameField', fieldId: 'F_status', from: 'status', to: 'Status' })
        }),
      )
      yield* TestClock.adjust('1 hour')
      yield* Fiber.join(fiber)
      assert.deepStrictEqual(
        sent.map((s) => [s.kind, s.at]),
        [
          ['createProjectV2View', 0],
          ['updateProjectV2View', PAUSE_MS],
          ['updateProjectV2Field', 2 * PAUSE_MS],
        ],
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('a write long after the last one is sent at once', () => {
    const { sent, layer } = timed()
    return Effect.gen(function* () {
      yield* write(live, { kind: 'renameField', fieldId: 'F_status', from: 'status', to: 'Status' })
      yield* TestClock.adjust('10 seconds')
      yield* write(live, { kind: 'renameField', fieldId: 'F_status', from: 'Status', to: 'status' })
      assert.deepStrictEqual(
        sent.map((s) => s.at),
        [0, 10_000],
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('a write soon after the last one waits only what is left of the pause', () => {
    const { sent, layer } = timed()
    return Effect.gen(function* () {
      yield* write(live, { kind: 'renameField', fieldId: 'F_status', from: 'status', to: 'Status' })
      yield* TestClock.adjust('500 millis')
      const fiber = yield* Effect.forkChild(
        write(live, { kind: 'renameField', fieldId: 'F_status', from: 'Status', to: 'status' }),
      )
      yield* TestClock.adjust('1 minute')
      yield* Fiber.join(fiber)
      assert.deepStrictEqual(
        sent.map((s) => s.at),
        [0, PAUSE_MS],
      )
    }).pipe(Effect.provide(layer))
  })
})

// The board of the Ready check's reads.
const BOARD = {
  github: { project: { owner: 'DemoOrg', number: 1, title: 'Demo' } },
  issueTypes: { parents: ['Feature'], children: ['Task', 'Bug'], standalone: ['Bug'] },
  subIssues: true,
  blockedBy: true,
  fields: {
    status: { name: 'Status', type: 'singleSelect', options: ['Todo', 'Ready', 'Done'] },
    priority: { name: 'Priority', type: 'singleSelect', options: ['P0'] },
    size: { name: 'Size', type: 'singleSelect', options: ['S'] },
  },
}

const rules = () => {
  const r = readyRules({ board: BOARD })
  assert.ok(r)
  return r
}

describe('the reads of one issue', () => {
  const waiting = (number: number, state: string, repo = 'o/r') => ({
    number,
    state,
    repository: { nameWithOwner: repo },
  })

  it('only the open issues of this repository wait on a closed one', () => {
    const graphql = () => ({
      repository: {
        issue: {
          state: 'CLOSED',
          blocking: {
            pageInfo: { hasNextPage: false },
            nodes: [waiting(1, 'OPEN'), waiting(2, 'CLOSED'), waiting(3, 'OPEN', 'o/other'), null],
          },
        },
      },
    })
    assert.match(waitingQuery('o/r', 9).query, /blocking\(first:100\)/)
    assert.deepStrictEqual(waitingOf(graphql(), 'o/r'), { closed: true, blocked: [1], more: false })
  })

  const onBoard = (items: unknown[]) => {
    const issue = {
      number: 7,
      title: 'a task',
      state: 'OPEN',
      repository: { nameWithOwner: 'o/r' },
      issueType: { name: 'Task' },
      parent: { number: 1 },
    }
    const graphql = () => ({ repository: { issue } })
    const board = () => ({ repository: { issue: { projectItems: { nodes: items } } } })
    return issueOnBoardOf(graphql(), board(), rules(), 'o/r')
  }
  const boardItem = (id: string, owner: string, over: Record<string, unknown> = {}) => ({
    id,
    isArchived: false,
    status: { name: 'Todo' },
    project: {
      id: `P_${id}`,
      number: 1,
      owner: { login: owner },
      field: { id: 'F', options: [{ id: 'o_ready', name: 'Ready' }] },
    },
    ...over,
  })

  it("the item is the one on the configured Project: another owner's project with the same number is not it", () => {
    const found = onBoard([boardItem('other', 'SomeoneElse'), boardItem('ours', 'DemoOrg')])
    assert.strictEqual(found.target?.item, 'ours')
    assert.strictEqual(onBoard([boardItem('other', 'SomeoneElse')]).target, null)
  })

  it('an issue field past the read comes back as such, from the query that asks for it', () => {
    const onIssue = readyRules({
      board: { ...BOARD, fields: { ...BOARD.fields, priority: { ...BOARD.fields.priority, kind: 'issue' } } },
    })
    assert.ok(onIssue)
    const queries: string[] = []
    const graphql = (query: string) => {
      queries.push(query)
      return {
        repository: {
          issue: {
            number: 7,
            title: 'a task',
            state: 'OPEN',
            repository: { nameWithOwner: 'o/r' },
            issueType: { name: 'Task' },
            parent: { number: 1 },
            issueFieldValues: { pageInfo: { hasNextPage: true }, nodes: [] },
          },
        },
      }
    }
    const board = () => ({ repository: { issue: { projectItems: { nodes: [boardItem('ours', 'DemoOrg')] } } } })
    const found = issueOnBoardOf(graphql(issueQuery(onIssue, 'o/r', 7).query), board(), onIssue, 'o/r')
    assert.strictEqual(found.facts.moreFields, true)
    assert.match(queries[0] ?? '', /issueFieldValues\(first:100\)\{ pageInfo\{ hasNextPage \}/)
  })

  it('an archived item is not on the board', () => {
    const found = onBoard([boardItem('old', 'DemoOrg', { isArchived: true })])
    assert.strictEqual(found.status, null)
    assert.strictEqual(found.target, null)
  })
})

// --- The port over GitHub's GraphQL API in memory ----------------------------------------------

// GitHub's GraphQL API in memory, for the board's reads and writes: the Project and the
// organization's issue types live in `state.live`, the read query answers from it, and the
// mutations change it as GitHub would (a new option without an id gets a new one, a name or a
// color given replaces the old). The items of the Project are state.live.items ({ Status:
// "Archived" }), the issues of each type state.live.typeCounts. Each call is logged: "read",
// "items", "search", "field", or the mutation's name.

// biome-ignore lint/suspicious/noExplicitAny: the state GitHub holds, as untyped as the JSON the API answers
type Json = Record<string, any>

const LIVE = {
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
  items: [{ Status: 'Archived' }, { Status: 'Todo' }, { Status: 'Archived' }],
  views: [] as Json[],
  typeCounts: { Chore: 4 } as Record<string, number>,
}

// How GitHub misbehaves: a mutation it refuses (fail) or answers without doing (noop), more pages
// than one read holds, items in two pages, an organization that does not resolve.
interface Quirks {
  fail?: string
  noop?: string
  more?: boolean
  moreTypes?: boolean
  moreViews?: boolean
  pages?: boolean
  noOrg?: boolean
  // The Project is not there, or the token cannot see it.
  noProject?: boolean
}

const MUTATION =
  /(createProjectV2Field|updateProjectV2Field|createIssueType|updateIssueType|createProjectV2View|updateProjectV2View)/

function github(live: Json = structuredClone(LIVE)) {
  const state = { live, quirks: {} as Quirks }
  const calls: string[] = []
  const times: number[] = []
  let n = 1000
  const id = (p: string) => `${p}_${++n}`
  const withIds = (options: Json[]) =>
    options.map((o) => ({ id: o.id || id('o'), name: o.name, color: o.color, description: o.description }))
  const fieldName = (f: string) => state.live.fields.find((x: Json) => x.id === f).name

  const graphql = (query: string, v: Json) =>
    Effect.gen(function* () {
      const s = state.live
      const q = state.quirks
      const name = MUTATION.exec(query)?.[1]
      if (name && q.fail === name) {
        return yield* new GhError({ args: ['api', 'graphql'], output: 'gh: Resource not accessible by integration' })
      }
      const kind =
        name ??
        (query.includes('items(')
          ? 'items'
          : query.includes('search(')
            ? 'search'
            : query.includes('field(name:')
              ? 'field'
              : 'read')
      calls.push(kind)
      if (name) times.push(yield* Clock.currentTimeMillis)
      if (!name && q.noOrg && query.includes('organization(')) {
        return yield* new GhError({
          args: ['api', 'graphql'],
          output: "gh: Could not resolve to an Organization with the login of 'DemoOrg'.",
        })
      }
      if (!name && q.noProject) return { organization: { id: 'O_1', projectV2: null } }
      if (name && name === q.noop) return { [name]: {} }
      const page = { hasNextPage: !!q.more }
      if (kind === 'field') {
        const f = s.fields.find((x: Json) => x.name === v.name)
        return { node: { field: f ? { id: f.id } : null } }
      }
      if (kind === 'items') {
        const all = (s.items ?? []).map((values: Json) => ({ v: values[v.field] ? { name: values[v.field] } : null }))
        const half = q.pages ? Math.ceil(all.length / 2) : all.length
        const nodes = v.after === 'p2' ? all.slice(half) : all.slice(0, half)
        const more = !!q.pages && v.after !== 'p2'
        return { node: { items: { nodes, pageInfo: { hasNextPage: more, endCursor: more ? 'p2' : null } } } }
      }
      if (kind === 'search') {
        const type = (/type:"([^"]+)"/.exec(v.q) as RegExpExecArray)[1] as string
        return { search: { issueCount: s.typeCounts?.[type] ?? 0 } }
      }
      if (!name && query.includes('user(')) {
        return {
          user: {
            id: 'U_1',
            projectV2: {
              id: 'PVT_1',
              url: 'https://github.com/users/someone/projects/1',
              fields: { nodes: s.fields, pageInfo: page },
              views: { nodes: s.views, pageInfo: { hasNextPage: false } },
            },
          },
        }
      }
      if (!name) {
        return {
          organization: {
            id: 'O_1',
            projectV2: {
              id: 'PVT_1',
              url: 'https://github.com/orgs/DemoOrg/projects/1',
              fields: { nodes: s.fields, pageInfo: page },
              views: { nodes: s.views, pageInfo: { hasNextPage: !!q.moreViews } },
            },
            issueTypes: { nodes: s.issueTypes, pageInfo: { hasNextPage: !!q.moreTypes } },
          },
        }
      }
      const input = v.input as Json
      if (name === 'createProjectV2View') {
        const view = {
          id: id('V'),
          number: s.views.length + 1,
          name: input.name,
          layout: input.layout,
          filter: '',
          fields: { nodes: (input.configuration?.visibleFieldIds ?? []).map((f: string) => ({ name: fieldName(f) })) },
          groupByFields: { nodes: [] },
          verticalGroupByFields: { nodes: [] },
          configured: !!input.configuration,
        }
        s.views.push(view)
        return { createProjectV2View: { projectV2View: { id: view.id } } }
      }
      if (name === 'updateProjectV2View') {
        const view = s.views.find((x: Json) => x.id === input.viewId)
        for (const k of ['name', 'layout', 'filter']) if (input[k] !== undefined) view[k] = input[k]
        if (input.configuration) {
          view.fields = { nodes: input.configuration.visibleFieldIds.map((f: string) => ({ name: fieldName(f) })) }
        }
        return { updateProjectV2View: { projectV2View: { id: view.id } } }
      }
      if (name === 'createProjectV2Field') {
        const f: Json = { id: id('F'), name: input.name, dataType: input.dataType }
        if (input.singleSelectOptions) f.options = withIds(input.singleSelectOptions)
        s.fields.push(f)
        return { createProjectV2Field: { projectV2Field: { id: f.id } } }
      }
      if (name === 'updateProjectV2Field') {
        const f = s.fields.find((x: Json) => x.id === input.fieldId)
        if (input.name) f.name = input.name
        if (input.singleSelectOptions) f.options = withIds(input.singleSelectOptions)
        return { updateProjectV2Field: { projectV2Field: { id: f.id } } }
      }
      if (name === 'createIssueType') {
        s.issueTypes.push({ id: id('T'), name: input.name, description: input.description ?? null })
        return { createIssueType: { issueType: { id: 'T' } } }
      }
      const t = s.issueTypes.find((x: Json) => x.id === input.issueTypeId)
      if (input.name) t.name = input.name
      if (input.description) t.description = input.description
      return { updateIssueType: { issueType: { id: t.id } } }
    })

  // The port over this GitHub, with its quirks; the clock moved past every pause between writes.
  const run = <A, E>(use: (store: BoardStore['Service']) => Effect.Effect<A, E>, quirks: Quirks = {}) =>
    Effect.gen(function* () {
      state.quirks = quirks
      const fiber = yield* Effect.forkChild(
        Effect.flatMap(BoardStore, use).pipe(
          Effect.provide(BoardStoreGitHub().pipe(Layer.provide(Gh.memory({ graphql })))),
        ),
      )
      yield* TestClock.adjust('1 hour')
      return yield* Fiber.join(fiber)
    })
  return { state, calls, times, run }
}

const liveView = (over: Json = {}) => ({
  id: 'V_old',
  number: 7,
  name: 'Old',
  layout: 'TABLE_LAYOUT',
  filter: '',
  fields: { nodes: [{ name: 'Status' }] },
  groupByFields: { nodes: [] },
  verticalGroupByFields: { nodes: [] },
  ...over,
})

const ORG = { owner: 'DemoOrg', ownerType: 'organization', number: 1 }

describe('BoardStoreGitHub: read', () => {
  it.effect("reads the Project, its fields and views, and the organization's issue types", () =>
    Effect.gen(function* () {
      const g = github()
      g.state.live.views = [liveView({ verticalGroupByFields: { nodes: [{ name: 'Status' }] } })]
      const state = yield* g.run((store) => store.read(ORG))
      assert.deepStrictEqual(
        [state.projectId, state.url, state.ownerId, state.viewsComplete],
        ['PVT_1', 'https://github.com/orgs/DemoOrg/projects/1', 'O_1', true],
      )
      assert.deepStrictEqual(
        state.fields.map((f) => f.name),
        ['Status'],
      )
      assert.deepStrictEqual(
        state.issueTypes?.map((t) => t.name),
        ['Feature', 'task', 'Chore'],
      )
      assert.deepStrictEqual([state.views[0]?.fields, state.views[0]?.columns], [['Status'], ['Status']])
      assert.deepStrictEqual(g.calls, ['read'])
    }),
  )

  it.effect('a view is read with its name, layout and filter; one with no filter has a blank one', () =>
    Effect.gen(function* () {
      const g = github()
      g.state.live.views = [
        liveView({ name: 'Plan', layout: 'BOARD_LAYOUT', filter: 'is:open' }),
        liveView({ id: 'V_2', filter: null }),
      ]
      const { views } = yield* g.run((store) => store.read(ORG))
      assert.deepStrictEqual(
        views.map((v) => [v.id, v.name, v.layout, v.filter]),
        [
          ['V_old', 'Plan', 'BOARD_LAYOUT', 'is:open'],
          ['V_2', 'Old', 'TABLE_LAYOUT', ''],
        ],
      )
    }),
  )

  it.effect("a user's Project: no issue types are read, and the board has none", () =>
    Effect.gen(function* () {
      const state = yield* github().run((store) => store.read({ owner: 'someone', ownerType: 'user', number: 1 }))
      assert.strictEqual(state.issueTypes, null)
      assert.strictEqual(state.ownerId, null)
    }),
  )

  it.effect('an organization that does not resolve: the failure says ownerType defaults to organization', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(github().run((store) => store.read(ORG), { noOrg: true }))
      assert.match(error.message, /Could not resolve to an Organization/)
      assert.match(error.message, /board\.github\.project\.ownerType.*organization/)
    }),
  )

  it.effect(
    'more fields, or more issue types, than one page: a failure, since what was not read would look missing',
    () =>
      Effect.gen(function* () {
        const fields = yield* Effect.flip(github().run((store) => store.read(ORG), { more: true }))
        assert.match(fields.message, /more than 100 fields/)
        const types = yield* Effect.flip(github().run((store) => store.read(ORG), { moreTypes: true }))
        assert.match(types.message, /more than 50 issue types/)
      }),
  )

  it.effect(
    'more views than one page, or a view with more visible fields: the board says its views are not whole',
    () =>
      Effect.gen(function* () {
        const views = yield* github().run((store) => store.read(ORG), { moreViews: true })
        assert.strictEqual(views.viewsComplete, false)
        const g = github()
        g.state.live.views = [liveView({ fields: { nodes: [], pageInfo: { hasNextPage: true } } })]
        assert.strictEqual((yield* g.run((store) => store.read(ORG))).viewsComplete, false)
      }),
  )

  it.effect('a Project that is not there, or the token cannot see: a failure naming it', () =>
    Effect.gen(function* () {
      const g = github()
      const error = yield* Effect.flip(g.run((store) => store.read({ ...ORG, number: 9 }), { noProject: true }))
      assert.strictEqual(error.message, 'no Project 9 of DemoOrg')
    }),
  )
})

describe('BoardStoreGitHub: countHolders', () => {
  it.effect('the items an option holds are counted across every page; the issues of a type by a search', () =>
    Effect.gen(function* () {
      const g = github()
      const counts = yield* g.run(
        (store) =>
          Effect.flatMap(store.read(ORG), (state) =>
            store.countHolders(state, [{ field: 'Status', option: 'Archived' }, { type: 'Chore' }]),
          ),
        { pages: true },
      )
      assert.strictEqual(g.calls.filter((c) => c === 'items').length, 2)
      assert.strictEqual(counts.get(removalKey({ field: 'Status', option: 'Archived' })), 2)
      assert.strictEqual(counts.get(removalKey({ type: 'Chore' })), 4)
    }),
  )

  it.effect("the search for a type's issues stays in the Project's organization", () => {
    const { calls, layer } = recorder(() => ({ search: { issueCount: 4 } }))
    return Effect.gen(function* () {
      yield* Effect.flatMap(BoardStore, (store) => store.countHolders(live, [{ type: 'Chore' }]))
      assert.deepStrictEqual(
        calls.map((c) => c.variables),
        [{ q: 'org:DemoOrg type:"Chore"' }],
      )
    }).pipe(Effect.provide(layer))
  })
})

describe('BoardStoreGitHub: apply', () => {
  it.effect('an update of options writes every existing option back with its id, so no item loses its value', () =>
    Effect.gen(function* () {
      const g = github()
      yield* g.run((store) =>
        Effect.flatMap(store.read(ORG), (state) =>
          store.apply(state, {
            kind: 'updateOptions',
            key: 'status',
            fieldId: 'F_status',
            name: 'Status',
            changes: ['add "Ready"'],
            options: [...(state.fields[0]?.options ?? []), { name: 'Ready', color: 'GRAY', description: '' }],
          }),
        ),
      )
      assert.deepStrictEqual(
        g.state.live.fields[0].options.map((o: Json) => (o.id.startsWith('o_') ? 'new' : o.id)),
        ['s1', 's3', 's9', 'new'],
      )
    }),
  )

  it.effect('an existing view takes its new name, layout, filter and fields in one update', () =>
    Effect.gen(function* () {
      const g = github()
      g.state.live.views = [liveView()]
      yield* g.run((store) =>
        Effect.flatMap(store.read(ORG), (state) =>
          store.apply(state, {
            kind: 'updateView',
            id: 'V_old',
            name: 'New',
            changes: [],
            input: { name: 'New', layout: 'BOARD_LAYOUT', filter: 'is:open', fields: ['Status'] },
          }),
        ),
      )
      const view = g.state.live.views[0]
      assert.deepStrictEqual(
        [view.name, view.layout, view.filter, view.fields.nodes.map((f: Json) => f.name)],
        ['New', 'BOARD_LAYOUT', 'is:open', ['Status']],
      )
    }),
  )

  it.effect("a write GitHub refuses is a failure with gh's message", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        github().run(
          (store) =>
            Effect.flatMap(store.read(ORG), (state) => store.apply(state, { kind: 'createIssueType', name: 'Debt' })),
          { fail: 'createIssueType' },
        ),
      )
      assert.strictEqual(error.message, 'gh: Resource not accessible by integration')
    }),
  )

  it.effect('a new view takes its filter with a second write, on the view just created', () =>
    Effect.gen(function* () {
      const g = github()
      yield* g.run((store) =>
        Effect.flatMap(store.read(ORG), (state) =>
          store.apply(state, {
            kind: 'createView',
            name: 'Open',
            layout: 'TABLE_LAYOUT',
            filter: 'is:open',
            fields: ['Status'],
          }),
        ),
      )
      assert.deepStrictEqual(g.calls, ['read', 'createProjectV2View', 'updateProjectV2View'])
      const open = g.state.live.views[0]
      assert.deepStrictEqual(
        [open.name, open.filter, open.fields.nodes.map((f: Json) => f.name)],
        ['Open', 'is:open', ['Status']],
      )
    }),
  )

  it.effect(
    'a view naming a field the same run created gets its id from the Project; one that is not there fails',
    () =>
      Effect.gen(function* () {
        const g = github()
        const create: BoardStep = { kind: 'createField', key: 'horizon', name: 'Horizon', dataType: 'TEXT' }
        const view: BoardStep = {
          kind: 'createView',
          name: 'Plan',
          layout: 'TABLE_LAYOUT',
          fields: ['Status', 'Horizon'],
        }
        yield* g.run((store) =>
          Effect.gen(function* () {
            const state = yield* store.read(ORG)
            yield* store.apply(state, create)
            yield* store.apply(state, view)
          }),
        )
        assert.ok(g.calls.includes('field'))
        assert.deepStrictEqual(
          g.state.live.views[0].fields.nodes.map((f: Json) => f.name),
          ['Status', 'Horizon'],
        )
        const lost = github()
        const error = yield* Effect.flip(
          lost.run(
            (store) =>
              Effect.gen(function* () {
                const state = yield* store.read(ORG)
                yield* store.apply(state, create)
                yield* store.apply(state, view)
              }),
            { noop: 'createProjectV2Field' },
          ),
        )
        assert.strictEqual(error.message, 'no field Horizon on the Project')
      }),
  )
})

// --- The Ready check's reads -------------------------------------------------------------------

const readyRulesOf = (board: Json) => {
  const r = readyRules({ board })
  assert.ok(r)
  return r
}

// GitHub for the Ready check: the Project's items in `state`, served in pages of `page` items,
// and the mutation that changes an item's status there. Each move is logged.
const item = (id: string, status: string, number: number, over: Json = {}) => ({
  id,
  isArchived: false,
  status: { name: status },
  f0: { __typename: 'ProjectV2ItemFieldSingleSelectValue' },
  f1: { __typename: 'ProjectV2ItemFieldSingleSelectValue' },
  ...over,
  content: {
    __typename: 'Issue',
    number,
    title: `issue ${number}`,
    state: 'OPEN',
    repository: { nameWithOwner: 'o/r' },
    issueType: { name: 'Task' },
    parent: { number: 1 },
    subIssuesSummary: { total: 0, completed: 0 },
    blockedBy: { pageInfo: { hasNextPage: false }, nodes: [] },
    ...over.content,
  },
})

const OPTIONS = [
  { id: 'o_todo', name: 'Todo' },
  { id: 'o_ready', name: 'Ready' },
  { id: 'o_done', name: 'Done' },
]

const ITEMS = () => [
  item('I_10', 'Todo', 10),
  item('I_11', 'Todo', 11, {
    content: {
      blockedBy: {
        pageInfo: { hasNextPage: false },
        nodes: [{ number: 10, state: 'OPEN', repository: { nameWithOwner: 'o/r' } }],
      },
    },
  }),
  item('I_12', 'Todo', 12, { f1: null }),
  item('I_13', 'Todo', 13, {
    content: { issueType: { name: 'Feature' }, subIssuesSummary: { total: 3, completed: 1 } },
  }),
  // Not at the first status, in another repository, closed, archived, a pull request.
  item('I_14', 'Ready', 14),
  item('I_15', 'Todo', 15, { content: { repository: { nameWithOwner: 'o/other' } } }),
  item('I_16', 'Todo', 16, { content: { state: 'CLOSED' } }),
  item('I_17', 'Todo', 17, { isArchived: true }),
  { id: 'I_18', isArchived: false, status: { name: 'Todo' }, content: { __typename: 'PullRequest' } },
]

// `fail`: the item whose move gh refuses ('any' for every one); `noop`: the moves answer without
// doing; `noRepo`: gh names no repository.
interface ReadyQuirks {
  fail?: string
  noop?: boolean
  noRepo?: boolean
  page?: number
  // The repository the session names (GITHUB_REPOSITORY, read by ../live.ts).
  repository?: string
  // The Project is not there, or the token cannot see it.
  noProject?: boolean
}

function readyGitHub() {
  const state = {
    options: OPTIONS as Json[],
    items: ITEMS() as Json[],
    quirks: {} as ReadyQuirks,
  }
  const moves: string[] = []
  const times: number[] = []
  const graphql = (query: string, v: Json) =>
    Effect.gen(function* () {
      if (query.includes('updateProjectV2ItemFieldValue')) {
        if (state.quirks.fail === 'any' || state.quirks.fail === v.item) {
          return yield* new GhError({ args: ['api', 'graphql'], output: 'gh: Resource not accessible' })
        }
        moves.push(`move ${v.item} ${v.option}`)
        times.push(yield* Clock.currentTimeMillis)
        if (!state.quirks.noop) {
          const moved = state.items.find((i) => i.id === v.item) as Json
          moved.status = { name: (state.options.find((o) => o.id === v.option) as Json).name }
        }
        return {}
      }
      if (state.quirks.noProject) return { organization: { projectV2: null } }
      const size = state.quirks.page ?? 100
      const start = v.after ? Number(v.after) : 0
      const end = start + size
      return {
        organization: {
          projectV2: {
            id: 'PVT_1',
            field: { id: 'F_status', options: state.options },
            items: {
              nodes: structuredClone(state.items.slice(start, end)),
              pageInfo: { hasNextPage: end < state.items.length, endCursor: String(end) },
            },
          },
        },
      }
    })
  const repository = Effect.suspend(() =>
    state.quirks.noRepo
      ? Effect.fail(new GhError({ args: ['repo', 'view'], output: 'gh: no default repository' }))
      : Effect.succeed('o/r'),
  )
  // The port over this GitHub, with its quirks; the clock moved past every pause between writes.
  const run = <A, E>(use: (store: BoardStore['Service']) => Effect.Effect<A, E>, quirks: ReadyQuirks = {}) =>
    Effect.gen(function* () {
      state.quirks = quirks
      const layer = BoardStoreGitHub(quirks.repository ? { repository: quirks.repository } : {}).pipe(
        Layer.provide(Gh.memory({ graphql, repository })),
      )
      const fiber = yield* Effect.forkChild(Effect.flatMap(BoardStore, use).pipe(Effect.provide(layer)))
      yield* TestClock.adjust('1 hour')
      return yield* Fiber.join(fiber)
    })
  const status = (id: string) => state.items.find((i) => i.id === id)?.status?.name
  return { state, moves, times, run, status }
}

describe('BoardStoreGitHub: the issues at the first status', () => {
  it.effect('only the open issues of this repository at the first status, on every page, each with its verdict', () =>
    Effect.gen(function* () {
      const g = readyGitHub()
      const issues = yield* g.run((store) => store.atFirstStatus(readyRulesOf(BOARD), 'o/r'), { page: 2 })
      assert.deepStrictEqual(
        issues.map((i) => [i.number, i.verdict.kind]),
        [
          [10, 'eligible'],
          [11, 'missing'],
          [12, 'missing'],
          [13, 'holds'],
        ],
      )
      assert.deepStrictEqual(issues[0]?.target, {
        project: 'PVT_1',
        item: 'I_10',
        field: 'F_status',
        option: 'o_ready',
      })
    }),
  )

  it.effect('an issue with more blockers than one read holds is not eligible, though none it read is open', () =>
    Effect.gen(function* () {
      const g = readyGitHub()
      g.state.items = [
        item('I_40', 'Todo', 40, { content: { blockedBy: { pageInfo: { hasNextPage: true }, nodes: [] } } }),
      ]
      const issues = yield* g.run((store) => store.atFirstStatus(readyRulesOf(BOARD), 'o/r'))
      assert.deepStrictEqual(
        issues.map((i) => [i.number, i.verdict]),
        [[40, { kind: 'missing', missing: ['more blockers than one read holds'] }]],
      )
    }),
  )

  it.effect('a field of kind issue is read on the issue, not on the item', () =>
    Effect.gen(function* () {
      const g = readyGitHub()
      const board = structuredClone(BOARD) as Json
      board.fields.priority.kind = 'issue'
      g.state.items = [
        item('I_30', 'Todo', 30, { content: { issueFieldValues: { nodes: [{ field: { name: 'Other' } }] } } }),
        item('I_31', 'Todo', 31, { content: { issueFieldValues: { nodes: [{ field: { name: 'Priority' } }] } } }),
      ]
      const issues = yield* g.run((store) => store.atFirstStatus(readyRulesOf(board), 'o/r'))
      assert.deepStrictEqual(
        issues.map((i) => [i.number, i.verdict]),
        [
          [30, { kind: 'missing', missing: ['Priority'] }],
          [31, { kind: 'eligible' }],
        ],
      )
    }),
  )

  it.effect('a ready status the Project does not have, or a Project that is not there: a failure naming it', () =>
    Effect.gen(function* () {
      const g = readyGitHub()
      g.state.options = OPTIONS.filter((o) => o.name !== 'Ready')
      const noReady = yield* Effect.flip(g.run((store) => store.atFirstStatus(readyRulesOf(BOARD), 'o/r')))
      assert.strictEqual(noReady.message, '"Ready" is not an option of Status (Todo, Done)')
      const gone = yield* Effect.flip(
        readyGitHub().run((store) => store.atFirstStatus(readyRulesOf(BOARD), 'o/r'), { noProject: true }),
      )
      assert.strictEqual(gone.message, 'no Project 1 of DemoOrg')
    }),
  )

  it.effect('other status names: the first status and the ready option are the configured ones', () =>
    Effect.gen(function* () {
      const g = readyGitHub()
      const board = structuredClone(BOARD) as Json
      board.fields.status = { name: 'Stato', type: 'singleSelect', options: ['Nuova', 'Pronta'], ready: 'Pronta' }
      g.state.options = [
        { id: 'o_new', name: 'Nuova' },
        { id: 'o_go', name: 'Pronta' },
      ]
      g.state.items = [item('I_20', 'Nuova', 20), item('I_21', 'Todo', 21)]
      const issues = yield* g.run((store) => store.atFirstStatus(readyRulesOf(board), 'o/r'))
      assert.deepStrictEqual(
        issues.map((i) => [i.number, i.target.option]),
        [[20, 'o_go']],
      )
    }),
  )

  it.effect('two moves are PAUSE_MS apart', () =>
    Effect.gen(function* () {
      const g = readyGitHub()
      const target = (item: string) => ({ project: 'PVT_1', item, field: 'F_status', option: 'o_ready' })
      yield* g.run((store) => Effect.andThen(store.moveToReady(target('I_10')), store.moveToReady(target('I_12'))))
      assert.deepStrictEqual(g.moves, ['move I_10 o_ready', 'move I_12 o_ready'])
      assert.strictEqual((g.times[1] as number) - (g.times[0] as number), PAUSE_MS)
    }),
  )

  it.effect('a move writes the ready option on the item; one GitHub refuses fails with its message', () =>
    Effect.gen(function* () {
      const g = readyGitHub()
      const target = { project: 'PVT_1', item: 'I_10', field: 'F_status', option: 'o_ready' }
      yield* g.run((store) => store.moveToReady(target))
      assert.deepStrictEqual(g.moves, ['move I_10 o_ready'])
      assert.strictEqual(g.status('I_10'), 'Ready')
      const error = yield* Effect.flip(readyGitHub().run((store) => store.moveToReady(target), { fail: 'I_10' }))
      assert.strictEqual(error.message, 'gh: Resource not accessible')
    }),
  )

  it.effect("the repository: the one the session names, else gh's, else a failure that says how to name it", () =>
    Effect.gen(function* () {
      const named = yield* readyGitHub().run((store) => store.repository, { noRepo: true, repository: 'o/other' })
      assert.strictEqual(named, 'o/other')
      assert.strictEqual(yield* readyGitHub().run((store) => store.repository), 'o/r')
      const error = yield* Effect.flip(readyGitHub().run((store) => store.repository, { noRepo: true }))
      assert.match(error.message, /no default repository\n\(gh repo set-default, or GITHUB_REPOSITORY, names it\)/)
    }),
  )
})
