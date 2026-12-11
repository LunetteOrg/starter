import { assert, describe, it } from '@effect/vitest'
import { reviewRounds, reviewWarnings } from './review-rounds.ts'

describe('the rounds of a review', () => {
  it('4, with a warning blocking in the first 2, when the file leaves them out', () => {
    assert.deepStrictEqual(reviewRounds({}), { maxRounds: 4, warningRounds: 2 })
    assert.deepStrictEqual(reviewRounds({ delivery: { review: { maxRounds: 7 } } }), { maxRounds: 7, warningRounds: 2 })
  })

  it('warns when no round is left in which only a blocker blocks', () => {
    assert.deepStrictEqual(reviewWarnings({ maxRounds: 4, warningRounds: 3 }), [])
    assert.deepStrictEqual(reviewWarnings({ maxRounds: 2, warningRounds: 2 }), [
      'delivery.review.warningRounds (2) is not below delivery.review.maxRounds (2): no round blocks on blockers only',
    ])
  })
})
