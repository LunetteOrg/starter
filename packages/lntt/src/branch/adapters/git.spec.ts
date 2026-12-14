import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { Gh } from '../../platform/gh.ts'
import { repository } from '../../testing/repository.ts'
import { Checkout } from '../ports/checkout.ts'
import { BranchBaseGit } from './branch-base-git.ts'
import { CheckoutGit } from './git.ts'

// CheckoutGit over git in memory (src/testing/repository.ts), with the base's own adapter on it.
const on =
  (repo: ReturnType<typeof repository>) =>
  <A, E>(program: Effect.Effect<A, E, Checkout>) =>
    program.pipe(
      Effect.provide(CheckoutGit),
      Effect.provide(BranchBaseGit),
      Effect.provide(repo.layer()),
      Effect.provide(Gh.memory({})),
    )

describe('CheckoutGit', () => {
  it.effect('the current branch, whether a name is taken, and the rename', () =>
    Effect.gen(function* () {
      const repo = repository()
      repo.commit('c1', null)
      repo.switch('ilmeskio/chore-98-orca-yaml', 'HEAD')
      repo.ref('refs/heads/chore/98/taken', 'HEAD')
      const checkout = yield* on(repo)(Checkout)
      assert.strictEqual(yield* on(repo)(checkout.current), 'ilmeskio/chore-98-orca-yaml')
      assert.deepStrictEqual(
        [yield* on(repo)(checkout.exists('chore/98/taken')), yield* on(repo)(checkout.exists('chore/98/free'))],
        [true, false],
      )
      yield* on(repo)(checkout.rename('chore/98/orca-yaml'))
      assert.deepStrictEqual(repo.renamed(), ['ilmeskio/chore-98-orca-yaml → chore/98/orca-yaml'])
    }),
  )

  it.effect("a detached HEAD: '' as the current branch, and the candidate pointing at it", () =>
    Effect.gen(function* () {
      const repo = repository()
      repo.commit('c1', null)
      repo.ref('refs/remotes/origin/rc/4', 'HEAD')
      repo.detach('HEAD')
      const checkout = yield* on(repo)(Checkout)
      assert.strictEqual(yield* on(repo)(checkout.current), '')
      assert.strictEqual(yield* on(repo)(checkout.candidateAtHead('rc/')), 'rc/4')
      assert.strictEqual(yield* on(repo)(checkout.candidateAtHead('candidate/')), null)
    }),
  )

  it.effect("git's failure is a BranchFailed with git's message", () =>
    Effect.gen(function* () {
      const repo = repository()
      repo.commit('c1', null)
      repo.detach('HEAD')
      repo.unreadableRefs()
      const failure = yield* on(repo)(Effect.flatMap(Checkout, (c) => c.candidateAtHead('rc/'))).pipe(Effect.flip)
      assert.deepStrictEqual(
        [failure._tag, failure.message],
        ['BranchFailed', 'git for-each-ref failed: fatal: bad object'],
      )
    }),
  )
})
