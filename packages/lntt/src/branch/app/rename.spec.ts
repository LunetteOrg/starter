import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { ISSUE_77, NO_SLUG, world } from '../../testing/branch.ts'
import { renameBranch } from './rename.ts'

describe('renameBranch', () => {
  it.effect('reads the convention back from a flattened name', () =>
    Effect.gen(function* () {
      const w = world()
      w.checkout.branch = 'ilmeskio/chore-98-orca-yaml'
      const r = yield* w.run(renameBranch)
      assert.deepStrictEqual([r.error, r.out], [null, 'ilmeskio/chore-98-orca-yaml → chore/98/orca-yaml'])
      assert.deepStrictEqual(w.checkout.renamed, ['chore/98/orca-yaml'])
    }),
  )

  it.effect('builds the name from the issue the host linked', () =>
    Effect.gen(function* () {
      const w = world()
      w.checkout.branch = 'ilmeskio/probe-a'
      w.issues[77] = ISSUE_77
      w.linked = 77
      const r = yield* w.run(renameBranch)
      assert.deepStrictEqual([r.error, r.out], [null, 'ilmeskio/probe-a → feat/77/branch-names-follow-type'])
    }),
  )

  it.effect('leaves the branch alone when it already follows, or when nothing can be derived', () =>
    Effect.gen(function* () {
      const w = world()
      w.checkout.branch = 'feat/77/branch-names'
      assert.deepStrictEqual(yield* w.run(renameBranch), { error: null, out: '', err: '' })
      w.checkout.branch = 'ilmeskio/probe-b'
      const r = yield* w.run(renameBranch)
      assert.strictEqual(r.error, null, 'a setup step must not fail on a name it cannot fix')
      assert.match(r.err, /holds nothing to rebuild it from; .*"\$\(pnpm exec lntt branch name --issue <n>\)"/)
      assert.deepStrictEqual(w.checkout.renamed, [])
    }),
  )

  it.effect('an issue that gives no valid name, or cannot be read, leaves the branch alone and says why', () =>
    Effect.gen(function* () {
      const w = world()
      w.checkout.branch = 'ilmeskio/probe-c'
      w.issues[12] = NO_SLUG
      w.linked = 12
      const slugless = yield* w.run(renameBranch)
      assert.strictEqual(slugless.error, null)
      assert.match(slugless.err, /built from the issue, is not a valid name: slug/)
      w.linked = 404
      const unread = yield* w.run(renameBranch)
      assert.strictEqual(unread.error, null)
      assert.match(unread.err, /could not read issue #404: gh api .* failed: HTTP 404/)
      assert.deepStrictEqual(w.checkout.renamed, [])
    }),
  )

  it.effect('a detached HEAD is said, not a failure', () =>
    Effect.gen(function* () {
      const w = world()
      w.checkout.branch = ''
      const r = yield* w.run(renameBranch)
      assert.deepStrictEqual([r.error, r.err], [null, 'lntt branch: HEAD is detached; nothing to rename'])
    }),
  )

  it.effect('never overwrites an existing branch', () =>
    Effect.gen(function* () {
      const w = world()
      w.checkout.branch = 'ilmeskio/chore-98-orca-yaml'
      w.checkout.branches = ['chore/98/orca-yaml']
      const r = yield* w.run(renameBranch)
      assert.strictEqual(r.error, null)
      assert.match(r.err, /chore\/98\/orca-yaml already exists; ilmeskio\/chore-98-orca-yaml stays as it is/)
      assert.deepStrictEqual(w.checkout.renamed, [])
    }),
  )

  it.effect('a configuration the loader refuses is its failure', () =>
    Effect.gen(function* () {
      const w = world()
      w.checkout.branch = 'ilmeskio/chore-98-orca-yaml'
      w.refused = '.agents/config.jsonc: delivery.branches.types must be an array'
      assert.strictEqual(
        (yield* w.run(renameBranch)).error,
        '.agents/config.jsonc: delivery.branches.types must be an array',
      )
    }),
  )
})
