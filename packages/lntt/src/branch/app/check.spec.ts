import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { world } from '../../testing/branch.ts'
import { checkBranches } from './check.ts'

const ZERO = '0000000000000000000000000000000000000000'
const SHA = '1111111111111111111111111111111111111111'

describe('checkBranches', () => {
  it.effect('lets the base through, and a branch that follows the convention', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* world().run(checkBranches({}))).error, null)
      assert.strictEqual((yield* world().run(checkBranches({ branch: 'feat/1/ok' }))).error, null)
    }),
  )

  it.effect('a name a tool gave says the name to rename it to; one with nothing to derive, the command', () =>
    Effect.gen(function* () {
      const flat = yield* world().run(checkBranches({ branch: 'ilmeskio/feat-77-branch-names' }))
      assert.match(flat.error ?? '', /rename it: git branch -m feat\/77\/branch-names$/)
      const bare = yield* world().run(checkBranches({ branch: 'ilmeskio/probe-b' }))
      assert.match(bare.error ?? '', /; rename it to the name pnpm exec lntt branch name --issue <n> prints$/)
    }),
  )

  it.effect('in the pre-push hook: the branches pushed, read from stdin, one line each', () =>
    Effect.gen(function* () {
      const w = world()
      w.stdin = `refs/heads/main ${SHA} refs/heads/wip ${ZERO}\nrefs/heads/x ${SHA} refs/heads/tmp ${ZERO}\n`
      const r = yield* w.run(checkBranches({ prePush: true }))
      assert.match(r.error ?? '', /^wip does not follow type\/issue\/slug.*\nlntt branch: tmp does not follow/)
    }),
  )

  it.effect('in the pre-push hook: tags and deletions pass, and the branch checked out is not asked', () =>
    Effect.gen(function* () {
      const w = world()
      w.checkout.branch = 'badly-named'
      w.stdin = `refs/tags/v1 ${SHA} refs/tags/v1 ${ZERO}\n(delete) ${ZERO} refs/heads/old-thing ${SHA}\n`
      assert.strictEqual((yield* w.run(checkBranches({ prePush: true }))).error, null)
    }),
  )

  it.effect('a stdin that cannot be read is a failure with its reason', () =>
    Effect.gen(function* () {
      const w = world()
      w.unread = 'EISDIR: illegal operation on a directory, read'
      const r = yield* w.run(checkBranches({ prePush: true }))
      assert.strictEqual(
        r.error,
        'cannot read the pushed refs from stdin: EISDIR: illegal operation on a directory, read',
      )
    }),
  )

  it.effect('stdin is read only in the pre-push hook', () =>
    Effect.gen(function* () {
      const w = world()
      w.unread = 'stdin was read'
      assert.strictEqual((yield* w.run(checkBranches({ branch: 'feat/1/ok' }))).error, null)
    }),
  )

  it.effect("a detached HEAD at a candidate's head is that candidate; anywhere else, a failure that says so", () =>
    Effect.gen(function* () {
      const w = world()
      w.config = { delivery: { candidate: { prefix: 'rc/' } } }
      w.checkout.branch = ''
      w.checkout.candidates['rc/'] = 'rc/4'
      assert.strictEqual((yield* w.run(checkBranches({}))).error, null)
      w.checkout.candidates = {}
      assert.strictEqual(
        (yield* w.run(checkBranches({}))).error,
        'HEAD is detached and no origin/rc/<n> points at it: switch to a branch, or give --branch',
      )
    }),
  )

  it.effect('a configuration the loader refuses is its failure', () =>
    Effect.gen(function* () {
      const w = world()
      w.refused = '.agents/config.jsonc: delivery.branches.types must be an array'
      assert.strictEqual(
        (yield* w.run(checkBranches({}))).error,
        '.agents/config.jsonc: delivery.branches.types must be an array',
      )
    }),
  )
})
