import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { automation } from '../../../testing/candidate.ts'
import { memoryPullRequest } from '../../adapters/candidate-memory.ts'
import { carryOver } from './carry-over.ts'

const MERGED = { number: 40, headRef: 'candidate/4', merged: true }
// Left on the merged candidate; moved by GitHub onto main when it deleted the branch; always on main.
const LEFT = { number: 12, baseRef: 'candidate/4' }
const MOVED = { number: 11, lastBaseChange: { from: 'candidate/4', to: 'main' } }
const ON_MAIN = { number: 13 }

describe('carryOver', () => {
  it.effect('nothing to move: no candidate created, nothing written', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [MERGED, ON_MAIN] } })
      assert.deepStrictEqual((yield* a.on(carryOver(a.run, memoryPullRequest(MERGED)))).move, [])
      assert.deepStrictEqual(a.writes(), [])
    }),
  )

  it.effect('creates the next candidate and moves onto it what the merged one left behind', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [MERGED, LEFT, MOVED, ON_MAIN] } })
      assert.deepStrictEqual((yield* a.on(carryOver(a.run, memoryPullRequest(MERGED)))).move, [11, 12])
      assert.deepStrictEqual(
        [11, 12, 13].map((n) => a.pullRequest(n).baseRef),
        ['candidate/5', 'candidate/5', 'main'],
      )
      assert.include(a.lines, 'candidate: candidate/4 merged, moving #11, #12 onto candidate/5.')
    }),
  )

  it.effect('a candidate already open takes them', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [MERGED, LEFT, { number: 50, headRef: 'candidate/5' }] } })
      yield* a.on(carryOver(a.run, memoryPullRequest(MERGED)))
      assert.strictEqual(a.pullRequest(12).baseRef, 'candidate/5')
      assert.notOk(a.writes().some((call) => call.startsWith('create')))
    }),
  )
})
