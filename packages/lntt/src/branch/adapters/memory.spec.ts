import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { BranchBase } from '../ports/branch-base.ts'
import { BranchBaseMemory, type BranchBaseState } from './memory.ts'

describe('BranchBaseMemory', () => {
  const state = (): BranchBaseState => ({
    bases: { new: { branch: 'candidate/13', ref: 'origin/candidate/13', reason: 'the open candidate', warning: null } },
    refs: ['origin/main', 'origin/candidate/13', 'sibling'],
    repositoryDefault: 'trunk',
    candidates: { 'candidate/': 'candidate/13' },
    asked: [],
  })

  it.effect('the bases given, by kind, recording what was asked; a kind with none is a BaseError', () =>
    Effect.gen(function* () {
      const given = state()
      const base = yield* BranchBase.pipe(Effect.provide(BranchBaseMemory(given)))
      assert.strictEqual((yield* base.of(null, 'new')).ref, 'origin/candidate/13')
      const error = yield* Effect.flip(base.of(null, 'head'))
      assert.strictEqual(error._tag, 'BaseError')
      assert.deepStrictEqual(given.asked, [
        { candidate: null, kind: 'new' },
        { candidate: null, kind: 'head' },
      ])
    }),
  )

  it.effect("the refs: origin/'s copy first, then the branch; a remote one the clone lacks is a BaseError", () =>
    Effect.gen(function* () {
      const base = yield* BranchBase.pipe(Effect.provide(BranchBaseMemory(state())))
      assert.deepStrictEqual(
        [yield* base.named('main'), yield* base.named('sibling'), yield* base.named('nowhere')],
        ['origin/main', 'sibling', null],
      )
      assert.strictEqual(yield* base.remote('main'), 'origin/main')
      assert.strictEqual((yield* Effect.flip(base.remote('sibling')))._tag, 'BaseError')
      assert.strictEqual(yield* base.defaultBranch({ base: 'main', prefix: 'candidate/' }), 'main')
      assert.strictEqual(yield* base.defaultBranch(null), 'trunk')
      assert.strictEqual(yield* base.repositoryDefault, 'trunk')
      assert.strictEqual(yield* base.candidateAtHead('candidate/'), 'candidate/13')
      assert.strictEqual(yield* base.candidateAtHead('rc/'), null)
    }),
  )
})
