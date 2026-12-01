// `lntt board sync`: the board brought to the `board` section of the configuration
// (docs/adr/lntt-command.md#decision). It reads the board, plans the steps (../domain/plan.ts),
// prints them, and in `apply` mode writes them one at a time through the BoardStore port and
// reads the board back; `check` fails when anything differs. It asks only for ports: BoardStore,
// ProjectConfig and Effect's Console.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { getValue } from '../../config/domain/project.ts'
import {
  type BoardConfig,
  type BoardRef,
  type BoardRemoval,
  describeStep,
  type ManualChange,
  planBoard,
  removalKey,
} from '../domain/plan.ts'
import { BoardFailed, BoardStore, planned } from '../ports/board-store.ts'
import { configured } from './configured.ts'
import { lines } from './report.ts'

const printManual = (manual: ManualChange[]) => {
  if (manual.length === 0) return Effect.void
  const entry = (m: ManualChange) =>
    `  ${m.what}: ${m.why}\n${m.url ? `    ${m.url}\n` : ''}${m.steps.map((s, i) => `    ${i + 1}. ${s}\n`).join('')}`
  return lines(`by hand, in GitHub's UI:\n${manual.map(entry).join('')}`)
}

// The plan from the board as read: planned once to learn which removals it has, whose counts
// are read only then, and again with them. It holds because planBoard lists the same removals
// whatever the counts: a count only enters the text of a manual entry. Any failure ends the run
// with the store's message.
const planOf = (board: BoardConfig, ref: BoardRef) =>
  Effect.gen(function* () {
    const store = yield* BoardStore
    const state = yield* store.read(ref)
    const removals: BoardRemoval[] = []
    yield* planned(() =>
      planBoard(board, state, (what) => {
        removals.push(what)
        return 0
      }),
    )
    const counts = removals.length > 0 ? yield* store.countHolders(state, removals) : new Map<string, number>()
    const plan = yield* planned(() => planBoard(board, state, (what) => counts.get(removalKey(what)) ?? 0))
    return { state, ...plan }
  }).pipe(Effect.mapError((error) => new BoardFailed({ message: `reading the board: ${error.message}` })))

export const syncBoard = Effect.fnUntraced(function* (mode: 'dry run' | 'apply' | 'check') {
  const { board, project } = yield* configured((data) => ({
    board: getValue(data, 'board') as BoardConfig,
    project: getValue(data, 'board.github.project') as BoardRef & { title?: string },
  }))
  const { state, steps, manual } = yield* planOf(board, project)
  const title = project.title ? ` (${project.title})` : ''
  yield* Console.log(`lntt board sync: ${project.owner} project ${project.number}${title}, ${mode}`)
  yield* lines(steps.length ? steps.map((s) => `  ${describeStep(s)}`).join('\n') : '  nothing to change')

  if (mode !== 'apply') {
    yield* printManual(manual)
    if (mode === 'check' && (steps.length || manual.length)) {
      return yield* new BoardFailed({
        message: `the board differs from the configuration: ${steps.length} changes, ${manual.length} by hand`,
      })
    }
    if (mode === 'dry run' && steps.length) yield* Console.log('run with --apply to make these changes')
    return
  }

  const store = yield* BoardStore
  for (const [i, step] of steps.entries()) {
    yield* store
      .apply(state, step)
      .pipe(
        Effect.catch((error) =>
          Effect.andThen(
            printManual(manual),
            Effect.fail(
              new BoardFailed({ message: `${describeStep(step)}: ${error.message}\napplied ${i} changes before it` }),
            ),
          ),
        ),
      )
  }
  if (steps.length) yield* Console.log(`applied ${steps.length} changes`)
  // Read back: every change must show, or the run says what still differs.
  const after = yield* planOf(board, project)
  if (after.steps.length) {
    return yield* new BoardFailed({
      message:
        `still differs after --apply:\n${after.steps.map((s) => `  ${describeStep(s)}`).join('\n')}\n` +
        '(a read right after a write can lag: run it again before changing anything)',
    })
  }
  yield* printManual(after.manual)
})
