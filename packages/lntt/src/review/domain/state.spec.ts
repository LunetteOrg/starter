import { assert, describe, it } from '@effect/vitest'
import { type ReviewState, roundCosts, roundLimit, roundRange } from './state.ts'

describe('what a round reads', () => {
  const ancestor = (yes: boolean) => () => yes

  it('the first round: the whole branch from where it left the base', () => {
    assert.deepStrictEqual(roundRange(null, 'feat/1/x', 'h2', 'mb', ancestor(true)), {
      round: 1,
      from: 'mb',
      whole: true,
      reason: 'first round',
    })
  })

  it('a later round: only what came after the last reviewed commit', () => {
    const state = { branch: 'feat/1/x', round: 2, reviewed: 'h1' } as ReviewState
    assert.deepStrictEqual(roundRange(state, 'feat/1/x', 'h2', 'mb', ancestor(true)), {
      round: 3,
      from: 'h1',
      whole: false,
      reason: 'the delta since h1',
    })
  })

  it('after a round where a reviewer failed on the first read, the whole branch again', () => {
    const state = { branch: 'feat/1/x', round: 1, reviewed: null } as ReviewState
    const range = roundRange(state, 'feat/1/x', 'h2', 'mb', () => true)
    assert.deepStrictEqual([range.round, range.from, range.whole], [2, 'mb', true])
  })

  it('after a rebase, or on another branch, the whole branch again', () => {
    const state = { branch: 'feat/1/x', round: 2, reviewed: 'h1' } as ReviewState
    assert.strictEqual(roundRange(state, 'feat/1/x', 'h2', 'mb', ancestor(false)).whole, true)
    assert.match(roundRange(state, 'feat/1/x', 'h2', 'mb', ancestor(false)).reason, /h1 is no longer in the branch/)
    assert.strictEqual(roundRange(state, 'feat/2/y', 'h2', 'mb', ancestor(true)).round, 1)
  })
})

describe('how many rounds a branch may take', () => {
  const state = { branch: 'feat/1/x', round: 4, reviewed: 'h1' } as ReviewState

  it('delivery.review.maxRounds, with no rounds allowed on the branch', () => {
    assert.strictEqual(roundLimit(null, 'feat/1/x', 4), 4)
    assert.strictEqual(roundLimit(state, 'feat/1/x', 4), 4)
  })

  it('plus the rounds a person allowed on this branch, and only on it', () => {
    const allowed = { ...state, allowed: 2 }
    assert.strictEqual(roundLimit(allowed, 'feat/1/x', 4), 6)
    assert.strictEqual(roundLimit(allowed, 'feat/2/y', 4), 4)
  })
})

describe("the costs of a branch's rounds", () => {
  it('a round that read files adds its cost to the branch; an empty delta adds none; another branch starts over', () => {
    const result = (head: string, tokens: number | null, cost: number | null) =>
      ({ head, tokens, cost, noTokens: ['x'], noUsd: [] }) as unknown as Parameters<typeof roundCosts>[2]
    const first = roundCosts(null, 'b', result('h1', 1500, 0.01), 1, true)
    assert.deepStrictEqual(first, [{ round: 1, head: 'h1', tokens: 1500, usd: 0.01, noTokens: ['x'], noUsd: [] }])
    const state = { branch: 'b', rounds: first } as unknown as ReviewState
    assert.deepStrictEqual(roundCosts(state, 'b', result('h1', null, null), 1, false), first)
    assert.deepStrictEqual(
      roundCosts(state, 'b', result('h2', 3000, 0.02), 2, true).map((r) => r.round),
      [1, 2],
    )
    assert.deepStrictEqual(
      roundCosts(state, 'c', result('h3', 10, 0.1), 1, true).map((r) => r.head),
      ['h3'],
    )
    assert.deepStrictEqual(roundCosts({ branch: 'b' } as ReviewState, 'b', result('h2', 1, 1), 2, false), [])
  })
})
