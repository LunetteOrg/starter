import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { BRANCH, reviewWorld, stateOf } from '../../testing/review-branch.ts'
import { savedAt } from '../adapters/ledger-memory.ts'
import { cost } from './cost.ts'

describe('what the rounds of a branch cost', () => {
  it.effect('the line of the pull request, and each round with the total', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      w.putState(stateOf())
      const { answer } = yield* w.run(cost)
      assert.strictEqual(answer?.line, '1 round, 1.5k tokens, 0.01 USD')
      const { branch, rounds, total } = answer?.document ?? {}
      assert.deepStrictEqual([branch, rounds?.length, total?.rounds, total?.usd], [BRANCH, 1, 1, 0.01])
    }),
  )

  it.effect('a branch with no state, or a detached HEAD, has no rounds', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      assert.strictEqual((yield* w.run(cost)).answer?.line, 'no rounds')
      w.repo.detach()
      const { answer } = yield* w.run(cost)
      assert.deepStrictEqual([answer?.line, answer?.document.branch], ['no rounds', 'HEAD'])
    }),
  )

  it.effect('only the rounds are needed; a state that cannot be read is a failure', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      w.putState({ branch: BRANCH, rounds: [{ round: 1, head: 'h', tokens: 10, usd: 0.5, noTokens: [], noUsd: [] }] })
      assert.strictEqual((yield* w.run(cost)).answer?.line, '1 round, 10 tokens, 0.50 USD')
      for (const text of [
        '{',
        'null',
        JSON.stringify(stateOf([], { branch: 'feat/2/y' })),
        `{"branch":"${BRANCH}","rounds":5}`,
      ]) {
        w.putState(text)
        assert.strictEqual(
          (yield* w.run(cost)).failed,
          `${savedAt('state', BRANCH)} cannot be read: pnpm exec lntt review status --clear removes it`,
          text,
        )
      }
    }),
  )
})
