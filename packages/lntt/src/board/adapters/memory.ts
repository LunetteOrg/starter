// BoardStoreMemory: the board's port (../ports/board-store.ts) on a board held in memory, for the
// specs of the use cases (docs/adr/lntt-architecture.md#adapters). It starts from a given state,
// applies each step to it as a board would (a new field, option or type gets an id, a rename keeps
// it), moves an issue off the first status, and records what it was asked, so a spec asserts the
// board that results rather than what was sent to a tool.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { type BoardState, type BoardStep, type LiveOption, removalKey } from '../domain/plan.ts'
import type { ProjectIssue, ReadyTarget } from '../domain/ready.ts'
import { BoardFailed, BoardStore } from '../ports/board-store.ts'

// The board a spec starts from, and how it misbehaves.
export interface BoardMemoryStart {
  state: BoardState
  // The issues at the first status, each with the verdict the board's facts give.
  atFirstStatus?: ProjectIssue[]
  // How many items or issues hold each value a removal would take away, by removalKey.
  holders?: ReadonlyMap<string, number>
  // The repository the store names; undefined: it cannot name one.
  repository?: string
  // A board that cannot be read: what every read answers.
  unreadable?: string
  // A failure the board answers to the step of this kind or the move of this issue.
  refuse?: (asked: BoardStep | ReadyTarget) => string | undefined
  // A write the board accepts and does not apply: what a read right after a write can show.
  lag?: (asked: BoardStep | ReadyTarget) => boolean
}

// The board as it is now, and every call made to it, in order.
export interface BoardMemory extends BoardMemoryStart {
  readonly asked: string[]
  readonly applied: BoardStep[]
  readonly moved: ReadyTarget[]
}

export function BoardStoreMemory(start: BoardMemoryStart) {
  const board: BoardMemory = {
    ...start,
    state: structuredClone(start.state),
    atFirstStatus: structuredClone(start.atFirstStatus ?? []),
    asked: [],
    applied: [],
    moved: [],
  }
  let next = 0
  const id = (prefix: string) => `${prefix}_mem${++next}`
  const failure = (asked: BoardStep | ReadyTarget) => {
    const message = board.refuse?.(asked)
    return message === undefined ? undefined : new BoardFailed({ message })
  }

  const unreadable = () =>
    board.unreadable === undefined ? undefined : Effect.fail(new BoardFailed({ message: board.unreadable }))

  const write = (step: BoardStep) => {
    const s = board.state
    const withIds = (options: (LiveOption | Omit<LiveOption, 'id'>)[]): LiveOption[] =>
      options.map((o) => ('id' in o ? { ...o } : { ...o, id: id('o') }))
    switch (step.kind) {
      case 'createField':
        s.fields.push({
          id: id('F'),
          databaseId: ++next,
          name: step.name,
          dataType: step.dataType,
          ...(step.options ? { options: withIds(step.options) } : {}),
        })
        return
      case 'renameField':
        for (const f of s.fields) if (f.id === step.fieldId) f.name = step.to
        return
      case 'updateOptions':
        for (const f of s.fields) if (f.id === step.fieldId) f.options = withIds(step.options)
        return
      case 'createIssueType':
        s.issueTypes?.push({ id: id('T'), name: step.name, description: step.description ?? null })
        return
      case 'renameIssueType':
        for (const t of s.issueTypes ?? []) if (t.id === step.id) t.name = step.to
        return
      case 'describeIssueType':
        for (const t of s.issueTypes ?? []) if (t.id === step.id) t.description = step.description
        return
      case 'createView':
        s.views.push({
          id: id('V'),
          number: s.views.length + 1,
          name: step.name,
          layout: step.layout,
          filter: step.filter ?? '',
          fields: step.fields ?? [],
          groupBy: [],
          columns: [],
        })
        return
      case 'updateView':
        for (const v of s.views) {
          if (v.id !== step.id) continue
          Object.assign(v, step.input)
        }
        return
    }
  }

  const layer = Layer.succeed(BoardStore)(
    BoardStore.of({
      read: () =>
        Effect.suspend(() => {
          board.asked.push('read')
          return unreadable() ?? Effect.succeed(structuredClone(board.state))
        }),
      countHolders: (_state, removals) =>
        Effect.sync(() => {
          board.asked.push('countHolders')
          return new Map(removals.map((what) => [removalKey(what), board.holders?.get(removalKey(what)) ?? 0]))
        }),
      apply: (_state, step) =>
        Effect.suspend(() => {
          board.asked.push(step.kind)
          const refused = failure(step)
          if (refused) return Effect.fail(refused)
          board.applied.push(step)
          if (!board.lag?.(step)) write(step)
          return Effect.void
        }),
      repository: Effect.suspend(() => {
        board.asked.push('repository')
        return board.repository === undefined
          ? Effect.fail(new BoardFailed({ message: 'no repository' }))
          : Effect.succeed(board.repository)
      }),
      atFirstStatus: () =>
        Effect.suspend(() => {
          board.asked.push('atFirstStatus')
          return unreadable() ?? Effect.succeed(structuredClone(board.atFirstStatus ?? []))
        }),
      moveToReady: (target) =>
        Effect.suspend(() => {
          board.asked.push('moveToReady')
          const refused = failure(target)
          if (refused) return Effect.fail(refused)
          board.moved.push(target)
          if (!board.lag?.(target)) {
            board.atFirstStatus = (board.atFirstStatus ?? []).filter((issue) => issue.target.item !== target.item)
          }
          return Effect.void
        }),
    }),
  )
  return { board, layer }
}
