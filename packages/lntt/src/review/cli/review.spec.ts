import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { BLOCKER, reviewWorld } from '../../testing/review-branch.ts'
import { lnttReview } from '../../testing/review-command.ts'

describe('lntt review: a round, and its exit code', () => {
  it.effect('0 clean, 1 with a finding open, 3 at the limit, 1 for a failure, its error line said once', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      assert.strictEqual((yield* lnttReview(['--base', 'main'], w)).code, 0)
      w.repo.commit({ 'a.ts': 'export const a = 3' })
      Object.assign(w.agent.answers, BLOCKER)
      assert.strictEqual((yield* lnttReview(['--base=main'], w)).code, 1)
      w.withConfig((review) => {
        review.maxRounds = 1
      })
      w.repo.commit({ 'a.ts': 'export const a = 4' })
      assert.strictEqual((yield* lnttReview([], w)).code, 3)
      w.repo.dirty = ' M a.ts'
      const failed = yield* lnttReview([], w)
      assert.strictEqual(failed.code, 1)
      assert.strictEqual(failed.err.match(/error:/g)?.length, 1)
    }),
  )

  it.effect('with no --base the project’s, and --plan asks no agent', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      const r = yield* lnttReview(['--plan'], w)
      assert.strictEqual(r.code, 0)
      assert.include(r.err, 'lntt review: base main: the default branch')
      assert.deepStrictEqual(w.agent.calls(), [])
    }),
  )

  it.effect('a usage error exits 2 and starts nothing: a flag or a word it does not know, a flag twice', () =>
    Effect.gen(function* () {
      for (const args of [['--nope'], ['nope'], ['--json'], ['--base'], ['--base', 'a', '--base', 'b']]) {
        const w = reviewWorld()
        const r = yield* lnttReview(args, w)
        assert.strictEqual(r.code, 2, JSON.stringify(args))
        assert.notStrictEqual(r.err, '')
        assert.deepStrictEqual([w.agent.calls(), w.locks.created], [[], []])
      }
    }),
  )
})

describe('lntt review allow', () => {
  it.effect('a whole number from 1, else exit 2; refused with exit 1 before any round', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      for (const rounds of ['0', '-1', 'x', '1.5', '']) {
        const r = yield* lnttReview(['allow', rounds], w)
        assert.deepStrictEqual(
          [r.code, r.err],
          [2, 'lntt review: give the rounds to allow, a whole number from 1'],
          rounds,
        )
      }
      for (const args of [['allow'], ['allow', '1', '2']])
        assert.strictEqual((yield* lnttReview(args, w)).code, 2, JSON.stringify(args))
      const early = yield* lnttReview(['allow', '1'], w)
      assert.strictEqual(early.code, 1)
      assert.match(early.err, /^lntt review: error: .*no round on feat\/1\/x yet/)
      yield* w.round()
      assert.strictEqual((yield* lnttReview(['allow', '2'], w)).code, 0)
      assert.strictEqual(w.state().allowed, 2)
    }),
  )
})
