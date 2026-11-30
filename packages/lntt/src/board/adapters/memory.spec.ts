import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import type { BoardState } from '../domain/plan.ts'
import { BoardStore } from '../ports/board-store.ts'
import { BoardStoreMemory } from './memory.ts'

const STATE: BoardState = {
  projectId: 'P',
  url: 'https://example.test/board',
  owner: 'DemoOrg',
  ownerId: 'O',
  fields: [
    {
      id: 'F_status',
      databaseId: 1,
      name: 'status',
      dataType: 'SINGLE_SELECT',
      options: [{ id: 's1', name: 'Todo', color: 'GRAY', description: '' }],
    },
  ],
  issueTypes: [],
  viewsComplete: true,
  views: [],
}

const ref = { owner: 'DemoOrg', number: 1 }

describe('BoardStoreMemory', () => {
  it.effect('applies a step as a board would: a rename keeps the id, a new option gets one', () => {
    const { board, layer } = BoardStoreMemory({ state: STATE })
    return Effect.gen(function* () {
      const store = yield* BoardStore
      const state = yield* store.read(ref)
      yield* store.apply(state, { kind: 'renameField', fieldId: 'F_status', from: 'status', to: 'Status' })
      yield* store.apply(state, {
        kind: 'updateOptions',
        key: 'status',
        fieldId: 'F_status',
        name: 'Status',
        changes: ['add "Done"'],
        options: [
          { id: 's1', name: 'Todo', color: 'GRAY', description: '' },
          { name: 'Done', color: 'PURPLE', description: '' },
        ],
      })
      const after = yield* store.read(ref)
      assert.strictEqual(after.fields[0]?.id, 'F_status')
      assert.strictEqual(after.fields[0]?.name, 'Status')
      assert.deepStrictEqual(
        after.fields[0]?.options?.map((o) => [o.id === 's1' ? 's1' : 'new', o.name]),
        [
          ['s1', 'Todo'],
          ['new', 'Done'],
        ],
      )
      assert.deepStrictEqual(board.asked, ['read', 'renameField', 'updateOptions', 'read'])
      assert.strictEqual(STATE.fields[0]?.name, 'status', 'the state it started from is left alone')
    }).pipe(Effect.provide(layer))
  })

  it.effect('a refused write fails and changes nothing; a lagging one is recorded and not applied', () => {
    const { board, layer } = BoardStoreMemory({
      state: STATE,
      refuse: (asked) => ('kind' in asked && asked.kind === 'createIssueType' ? 'not permitted' : undefined),
      lag: (asked) => 'kind' in asked && asked.kind === 'renameField',
    })
    return Effect.gen(function* () {
      const store = yield* BoardStore
      const error = yield* Effect.flip(store.apply(STATE, { kind: 'createIssueType', name: 'Bug' }))
      assert.strictEqual(error.message, 'not permitted')
      yield* store.apply(STATE, { kind: 'renameField', fieldId: 'F_status', from: 'status', to: 'Status' })
      assert.strictEqual(board.state.fields[0]?.name, 'status')
      assert.deepStrictEqual(
        board.applied.map((s) => s.kind),
        ['renameField'],
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect('a move takes the issue off the first status; no repository is a failure', () => {
    const target = { project: 'P', item: 'I_1', field: 'F_status', option: 'o_ready' }
    const { board, layer } = BoardStoreMemory({
      state: STATE,
      atFirstStatus: [
        {
          number: 1,
          title: 'one',
          type: 'Task',
          parent: null,
          openSubIssues: 0,
          blockers: [],
          moreBlockers: false,
          moreFields: false,
          fields: [],
          verdict: { kind: 'eligible' },
          target,
        },
      ],
    })
    return Effect.gen(function* () {
      const store = yield* BoardStore
      yield* store.moveToReady(target)
      assert.deepStrictEqual(yield* store.atFirstStatus({} as never, 'o/r'), [])
      assert.deepStrictEqual(board.moved, [target])
      assert.strictEqual((yield* Effect.flip(store.repository)).message, 'no repository')
    }).pipe(Effect.provide(layer))
  })
})
