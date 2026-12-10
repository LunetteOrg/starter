import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { type AutomationStart, automation, candidateConfig } from '../../../testing/candidate.ts'
import { type MemoryIssue, memoryPullRequest } from '../../adapters/candidate-memory.ts'
import { candidateBody, recordMerges } from '../../domain/candidate-body.ts'
import { closeCandidateIssues } from './close-issues.ts'

const IN_RELEASE = [
  {
    item: 'I',
    project: 'P',
    title: 'board',
    field: 'F',
    options: [
      { id: 'rel', name: 'In release' },
      { id: 'done', name: 'Done' },
    ],
    current: 'rel',
  },
]

// candidate/4 merged, its body recording pull requests that close `closes`.
const merged = (
  closes: string[],
  issues: MemoryIssue[],
  boards: AutomationStart['boards'] = null,
  title = 'ci: cache',
) => {
  const body = recordMerges(candidateBody(candidateConfig, 4), [{ number: 70, title, closes }])
  const a = automation({ repository: { issues }, boards })
  const pr = memoryPullRequest({ number: 40, headRef: 'candidate/4', merged: true, body })
  return Effect.map(Effect.result(a.on(closeCandidateIssues(a.run, pr))), (result) => ({
    ...a,
    decision: result._tag === 'Success' ? result.success : null,
    failure: result._tag === 'Failure' ? result.failure.message : null,
  }))
}

describe('closeCandidateIssues', () => {
  it.effect('closes the open issues of the body, and leaves the closed ones and the pull requests', () =>
    Effect.gen(function* () {
      const issues = [{ number: 69 }, { number: 71, closed: true }, { number: 72, isPr: true }]
      const a = yield* merged(['#69', '#71', 'o/other#3', '#72'], issues)
      assert.deepStrictEqual(a.decision, { close: [69], alreadyClosed: [71], notIssues: [72] })
      assert.deepStrictEqual(a.writes(), ['close issue 69'])
    }),
  )

  it.effect("a closing word in a pull request's title closes nothing", () =>
    Effect.gen(function* () {
      const a = yield* merged(['#69'], [{ number: 69 }, { number: 58 }], null, 'chore: close #58')
      assert.deepStrictEqual(a.decision?.close, [69])
    }),
  )

  it.effect('an issue that cannot be read does not stop the others, and fails the run naming it', () =>
    Effect.gen(function* () {
      const a = yield* merged(['#9999', '#69'], [{ number: 69 }])
      assert.deepStrictEqual(a.writes(), ['close issue 69'])
      assert.strictEqual(a.failure, 'issues not closed by the merge of candidate/4: #9999: issue 9999: not found')
    }),
  )

  it.effect('the issues move to the done status, one closed by hand before the merge included', () =>
    Effect.gen(function* () {
      for (const closed of [false, true]) {
        const a = yield* merged(['#69'], [{ number: 69, closed }], { entries: { 69: structuredClone(IN_RELEASE) } })
        assert.deepStrictEqual(a.boards.moves, ['I to done'])
      }
    }),
  )

  it.effect('a board that fails is reported apart from the close, which is done', () =>
    Effect.gen(function* () {
      const a = yield* merged(['#69'], [{ number: 69 }], { fail: [69] })
      assert.deepStrictEqual(a.writes(), ['close issue 69'])
      assert.strictEqual(a.failure, 'issues not moved to "Done": #69: the boards of #69 cannot be read')
    }),
  )
})
