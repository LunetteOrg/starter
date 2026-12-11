import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { type AutomationStart, automation } from '../../../testing/candidate.ts'
import type { BoardEntry } from '../../domain/board-entry.ts'
import { setBoardStatus } from './board-status.ts'

// An issue's item on project P-<item>, at Todo.
const entry = (item: string, options = ['Todo', 'In release', 'Done'], over: Partial<BoardEntry> = {}): BoardEntry => ({
  item,
  project: `P-${item}`,
  title: 'board',
  field: `F-${item}`,
  options: options.map((name) => ({ id: `opt-${name}`, name })),
  current: 'opt-Todo',
  ...over,
})

const set = (boards: AutomationStart['boards'], issues = [69], status = 'In release') => {
  const a = automation({ boards })
  return Effect.map(Effect.result(a.on(setBoardStatus(a.run, issues, status))), (result) => ({
    moves: a.boards.moves,
    said: a.lines.join('\n'),
    lines: a.lines,
    moved: result._tag === 'Success' ? result.success.moved : null,
    skipped: result._tag === 'Success' ? result.success.skipped : null,
    failure: result._tag === 'Failure' ? result.failure.message : null,
  }))
}

describe('setBoardStatus', () => {
  it.effect('moves the issue on every project that has the status, whatever its case', () =>
    Effect.gen(function* () {
      const a = yield* set({ entries: { 69: [entry('i1'), entry('i2', ['in release'], { current: undefined })] } })
      assert.deepStrictEqual(a.moves, ['i1 to opt-In release', 'i2 to opt-in release'])
      assert.deepStrictEqual([a.moved, a.skipped], [[69], []])
      assert.strictEqual(a.said, 'candidate: board "In release": moved #69; skipped none.')
    }),
  )

  it.effect('an issue already at the status is left alone, in neither list', () =>
    Effect.gen(function* () {
      const a = yield* set({ entries: { 69: [entry('i1', undefined, { current: 'opt-In release' })] } })
      assert.deepStrictEqual([a.moves, a.moved, a.skipped], [[], [], []])
    }),
  )

  it.effect('a project without the status is a notice with the options it has and how to add one', () =>
    Effect.gen(function* () {
      const a = yield* set({ entries: { 69: [entry('i1', ['Todo', 'Done'])] } })
      assert.deepStrictEqual([a.moves, a.skipped], [[], [69]])
      assert.match(
        a.said,
        /::notice .*"In release" is not an option.*\(Todo, Done\).*delivery\.candidate\.status.*github-board skill, references\/github-project\.md/,
      )
    }),
  )

  it.effect('a project without the status does not stop the next one, and the issue counts as moved', () =>
    Effect.gen(function* () {
      const a = yield* set({ entries: { 69: [entry('i1', ['Todo']), entry('i2')] } })
      assert.deepStrictEqual([a.moves, a.moved, a.skipped], [['i2 to opt-In release'], [69], []])
    }),
  )

  it.effect('a project without a Status field, and an issue on no project, are notices', () =>
    Effect.gen(function* () {
      const a = yield* set({ entries: { 69: [entry('i1', [], { field: null })] } }, [69, 70])
      assert.deepStrictEqual(a.skipped, [69, 70])
      assert.match(a.said, /::notice .*project "board" has no Status field: #69/)
      assert.match(a.said, /::notice .*#70 is on no project/)
    }),
  )

  it.effect('without a token for the boards the whole step is one notice', () =>
    Effect.gen(function* () {
      const a = yield* set(null, [69, 70])
      assert.deepStrictEqual([a.moved, a.skipped], [[], [69, 70]])
      assert.strictEqual(a.lines.length, 1)
      assert.match(a.said, /^::notice .*no token with the Projects permission: #69, #70 stay/)
      assert.deepStrictEqual((yield* set(null, [])).lines, [])
    }),
  )

  it.effect('a refused token is a notice, and the next issue is still moved', () =>
    Effect.gen(function* () {
      const a = yield* set({ entries: { 69: [entry('i1')], 70: [entry('i2')] }, refuse: ['P-i1'] }, [69, 70])
      assert.deepStrictEqual([a.moved, a.skipped], [[70], [69]])
      assert.match(a.said, /::notice .*Projects permission on a project of #69.*not permitted on P-i1/)
    }),
  )

  it.effect('a refusal after a first project was written leaves the issue moved on that one', () =>
    Effect.gen(function* () {
      const a = yield* set({ entries: { 69: [entry('i1'), entry('i2')] }, refuse: ['P-i2'] })
      assert.deepStrictEqual([a.moves, a.moved, a.skipped], [['i1 to opt-In release'], [69], []])
    }),
  )

  it.effect('any other failure fails the step, naming the issue, after the others are done', () =>
    Effect.gen(function* () {
      const a = yield* set({ entries: { 70: [entry('i2')] }, fail: [69] }, [69, 70])
      assert.deepStrictEqual(a.moves, ['i2 to opt-In release'])
      assert.strictEqual(a.failure, 'issues not moved to "In release": #69: the boards of #69 cannot be read')
    }),
  )
})
