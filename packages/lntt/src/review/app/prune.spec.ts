import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { reviewWorld } from '../../testing/review-branch.ts'
import { prune } from './prune.ts'

// Four branches with a state, of which one is gone and one is merged.
const world = () => {
  const w = reviewWorld()
  for (const branch of ['feat/4/remote', 'feat/3/merged', 'feat/2/gone', 'feat/1/x']) w.putState('{}', branch)
  w.putClosed([], 'feat/2/gone')
  w.repo.refs = {
    local: new Map([
      ['feat/1/x', false],
      ['feat/3/merged', true],
    ]),
    remote: new Set(['feat/4/remote']),
    checkedOut: new Set(['feat/1/x']),
  }
  return w
}

describe('the states of branches that are gone', () => {
  it.effect('are removed, in order, each with why', () =>
    Effect.gen(function* () {
      const w = world()
      assert.deepStrictEqual((yield* w.run(prune(false))).out.split('\n'), [
        'lntt review: pruned feat/2/gone (no branch of that name is left): state and ledger',
        'lntt review: pruned feat/3/merged (its upstream is gone): state',
      ])
      assert.deepStrictEqual([...w.ledger.states.keys()].sort(), ['feat/1/x', 'feat/4/remote'])
      assert.strictEqual(w.ledger.closed.size, 0)
      assert.strictEqual((yield* w.run(prune(false))).out, 'lntt review: nothing to prune')
    }),
  )

  it.effect('a dry one only says it', () =>
    Effect.gen(function* () {
      const w = world()
      assert.deepStrictEqual((yield* w.run(prune(true))).out.split('\n'), [
        'lntt review: would prune feat/2/gone (no branch of that name is left)',
        'lntt review: would prune feat/3/merged (its upstream is gone)',
      ])
      assert.deepStrictEqual([w.ledger.states.size, w.ledger.closed.size], [4, 1])
    }),
  )

  it.effect('a ledger that cannot be listed is a failure, never "nothing to prune"', () =>
    Effect.gen(function* () {
      const w = world()
      w.ledger.fails = 'PermissionDenied'
      const r = yield* w.run(prune(false))
      assert.deepStrictEqual([r.failed, r.out], ['PermissionDenied', ''])
    }),
  )
})
