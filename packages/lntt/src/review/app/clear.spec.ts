import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { BRANCH, LIVE, reviewWorld, stateOf } from '../../testing/review-branch.ts'
import { clear } from './clear.ts'

const MERGED = { merged: true, why: 'in origin/main' }

describe('the state of a branch cleared', () => {
  it.effect('refused while the branch is not merged, or when that cannot be told: the state stays', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      w.putState(stateOf())
      w.repo.merged = { merged: null, why: 'no base to compare with (no origin/main in this clone)' }
      assert.strictEqual(
        (yield* w.run(clear)).failed,
        "the state is feat/1/x's, the current branch, and whether it is merged cannot be told (no base to compare with (no origin/main in this clone)): nothing cleared",
      )
      w.repo.merged = { merged: false, why: 'not in origin/main' }
      assert.strictEqual(
        (yield* w.run(clear)).failed,
        "the state is feat/1/x's, the current branch, and it is not merged (not in origin/main): nothing cleared",
      )
      assert.isTrue(w.ledger.states.has(BRANCH))
    }),
  )

  it.effect('once merged, the state, the closed findings and the progress go, and no lock is taken', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      w.putState(stateOf())
      w.putClosed([])
      w.progress.events = []
      w.repo.merged = MERGED
      assert.strictEqual((yield* w.run(clear)).out, "lntt review: cleared feat/1/x's state, ledger and progress")
      assert.deepStrictEqual([w.ledger.states.size, w.ledger.closed.size, w.progress.events], [0, 0, null])
      assert.deepStrictEqual(w.locks.created, [])
    }),
  )

  it.effect('an unreadable state of a branch not merged goes alone: its closed findings stay', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      w.putState('{')
      w.putClosed([])
      assert.strictEqual((yield* w.run(clear)).out, 'lntt review: cleared an unreadable state: its state')
      assert.deepStrictEqual([w.ledger.states.size, w.ledger.closed.size], [0, 1])
    }),
  )

  it.effect('a branch with nothing kept, or a detached HEAD: nothing to clear', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      assert.strictEqual((yield* w.run(clear)).out, 'lntt review: nothing to clear')
      w.repo.detach()
      assert.strictEqual((yield* w.run(clear)).out, 'lntt review: nothing to clear')
    }),
  )

  it.effect('refused while a command holds the worktree, one just starting included: nothing goes', () =>
    Effect.gen(function* () {
      const w = reviewWorld()
      w.putState(stateOf())
      w.repo.merged = MERGED
      for (const [lock, said] of [
        [`${LIVE} lntt review`, `lntt review is running in this worktree (pid ${LIVE})`],
        [`${LIVE} lntt review reply`, `lntt review reply is running in this worktree (pid ${LIVE})`],
        ['', 'a round is running in this worktree (pid starting)'],
      ] as const) {
        w.hold(lock)
        assert.strictEqual((yield* w.run(clear)).failed, `${said}: nothing cleared`)
        assert.deepStrictEqual([w.ledger.states.size, w.locked()], [1, true])
      }
    }),
  )
})
