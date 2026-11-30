import { assert, describe, it } from '@effect/vitest'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as TestClock from 'effect/testing/TestClock'
import { Gh } from '../../gh/gh.ts'
import type { BoardState, Step } from '../domain/plan.ts'
import { readyRules } from '../domain/ready.ts'
import { BoardStore } from '../ports/board-store.ts'
import { BoardStoreGitHub, issueOnBoardOf, issueQuery, PAUSE_MS, waitingOf, waitingQuery } from './github.ts'

// One step written through the port, as the store sends it.
const write = (state: BoardState, step: Step) => Effect.flatMap(BoardStore, (store) => store.apply(state, step))

// One step written, with the clock moved past any pause before a write.
const applyStep = (state: BoardState, step: Step) =>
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
