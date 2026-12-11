import { assert, describe, it } from '@effect/vitest'
import { type RoundCost, reviewCost } from './cost.ts'

describe("the cost of a branch's rounds", () => {
  const cost = (
    round: number,
    tokens: number | null,
    usd: number | null,
    more: Partial<RoundCost> = {},
  ): RoundCost => ({
    round,
    head: `h${round}`,
    tokens,
    usd,
    noTokens: [],
    noUsd: [],
    ...more,
  })

  it('the rounds, their tokens and their USD summed, exact in the object', () => {
    const total = reviewCost([cost(1, 212_340, 0.611), cost(2, 200_000, 0.62)])
    assert.deepStrictEqual(total, {
      rounds: 2,
      tokens: 412_340,
      usd: 1.231,
      noTokens: [],
      noUsd: [],
      unrecorded: [],
      line: '2 rounds, 412.3k tokens, 1.23 USD',
    })
    assert.strictEqual(reviewCost([cost(1, 1500, 0.01)]).line, '1 round, 1.5k tokens, 0.01 USD')
    // Rounds of a state saved before the rounds were kept: named, never counted as free.
    const late = reviewCost([cost(3, 1500, 0.01)])
    assert.deepStrictEqual(late.unrecorded, [1, 2])
    assert.strictEqual(late.line, '1 round, 1.5k tokens, 0.01 USD; not recorded: rounds 1, 2')
    assert.strictEqual(reviewCost([cost(2, 1500, 0.01)]).line, '1 round, 1.5k tokens, 0.01 USD; not recorded: round 1')
    assert.deepStrictEqual(reviewCost([cost(1, 1500, 0.01), cost(3, 1500, 0.01)]).unrecorded, [2])
    assert.strictEqual(reviewCost([], 2).line, 'no rounds; not recorded: rounds 1, 2')
    assert.strictEqual(reviewCost([cost(1, 2_000_000, 3)]).line, '1 round, 2M tokens, 3.00 USD')
  })

  it('the rounds with agents that reported no USD or no tokens, each with its agents', () => {
    const total = reviewCost([
      cost(1, 1000, 0.5),
      cost(2, 1000, 0.25, { noUsd: ['opencode opencode/x', 'claude opus'] }),
      cost(3, null, 0.25, { noTokens: ['codex gpt'], noUsd: ['codex gpt'] }),
    ])
    assert.deepStrictEqual([total.noTokens, total.noUsd], [[3], [2, 3]])
    assert.strictEqual(
      total.line,
      '3 rounds, 2k tokens, 1.00 USD; no tokens: round 3 (codex gpt); no USD: round 2 (opencode opencode/x, claude opus), round 3 (codex gpt)',
    )
  })

  it('no round reporting any tokens or USD: said in place of the figure', () => {
    const total = reviewCost([cost(1, null, null, { noTokens: ['a'], noUsd: ['a'] })])
    assert.deepStrictEqual([total.tokens, total.usd], [null, null])
    assert.strictEqual(total.line, '1 round, no tokens, no USD; no tokens: round 1 (a); no USD: round 1 (a)')
  })

  it('no rounds', () => {
    assert.deepStrictEqual(reviewCost([]), {
      rounds: 0,
      tokens: null,
      usd: null,
      noTokens: [],
      noUsd: [],
      unrecorded: [],
      line: 'no rounds',
    })
  })
})
