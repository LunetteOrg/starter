import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { reviewWorld } from '../../testing/review-branch.ts'

describe('more rounds allowed', () => {
  it.effect('a person allows more rounds for the branch, and the next round runs; refused before any round', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      const refused = yield* w.allow(1)
      assert.strictEqual(refused.ended, 'failed')
      assert.match(refused.err, /no round on feat\/1\/x yet/)
      assert.strictEqual(w.progress.events, null, 'a refused allow starts no progress')
      assert.strictEqual(w.locked(), false, 'the lock goes with the refusal')

      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      assert.strictEqual((yield* w.round()).ended, 'limit')
      const allow = yield* w.allow(2)
      assert.strictEqual(allow.ended, 'clean', allow.err)
      assert.match(allow.err, /feat\/1\/x may take 3 rounds: delivery\.review\.maxRounds \(1\) and 2 allowed/)
      assert.deepStrictEqual(
        w.events().map((e) => [e.type, e.allowed]),
        [['allow', 2]],
        'the band no longer shows the limit',
      )
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'clean', r.err)
      assert.strictEqual(w.state().allowed, 2, 'kept by the round')
      assert.strictEqual((yield* w.allow(1)).ended, 'clean')
      assert.strictEqual(w.state().allowed, 3, 'added to what was allowed')
    })
  })

  it.effect('the rounds allowed count in the limit, and stay with their branch', () => {
    const w = reviewWorld()
    return Effect.gen(function* () {
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      yield* w.round()
      yield* w.allow(1)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      assert.strictEqual((yield* w.round()).ended, 'clean')
      w.repo.commit({ 'a.ts': 'export const a = 4' })
      const r = yield* w.round()
      assert.strictEqual(r.ended, 'limit', r.err)
      assert.match(r.err, /delivery\.review\.maxRounds \(1\) and 1 allowed on feat\/1\/x/)
      w.repo.switch('feat/2/y', true)
      w.repo.commit({ 'a.ts': 'export const a = 5' })
      assert.match((yield* w.allow(1)).err, /no round on feat\/2\/y yet/)
      assert.strictEqual((yield* w.round()).ended, 'clean')
      assert.strictEqual(w.state('feat/2/y').allowed, undefined, 'a new branch starts with nothing allowed')
      assert.strictEqual(w.state().allowed, 1)
    })
  })
})
