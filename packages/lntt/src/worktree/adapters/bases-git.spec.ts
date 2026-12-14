import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { BranchBaseMemory, type BranchBaseState } from '../../branch/adapters/memory.ts'
import { Bases } from '../ports/bases.ts'
import { BasesGit } from './bases-git.ts'

// BasesGit over the branch area's BranchBase port, in memory.
const over = (state: Partial<BranchBaseState> = {}) =>
  BasesGit.pipe(
    Layer.provide(
      BranchBaseMemory({
        bases: {},
        refs: ['origin/main', 'sibling'],
        repositoryDefault: 'main',
        candidates: {},
        asked: [],
        ...state,
      }),
    ),
  )

describe('BasesGit', () => {
  it.effect("a base given by name: its remote's copy, else the local branch, else the name itself", () =>
    Effect.gen(function* () {
      const bases = yield* Bases
      assert.deepStrictEqual(
        [yield* bases.given('main'), yield* bases.given('sibling'), yield* bases.given('nowhere')],
        ['origin/main', 'sibling', 'nowhere'],
      )
    }).pipe(Effect.provide(over())),
  )

  it.effect("the project's base, with its reason, or the warning when there is one", () =>
    Effect.gen(function* () {
      const bases = yield* Bases
      assert.deepStrictEqual(yield* bases.project(null, 'new'), {
        ref: 'origin/candidate/13',
        said: 'base origin/candidate/13: the open candidate',
      })
      assert.deepStrictEqual(yield* bases.project(null, 'hotfix'), {
        ref: 'origin/main',
        said: 'the open candidate is unknown: the base is origin/main',
      })
    }).pipe(
      Effect.provide(
        over({
          bases: {
            new: {
              branch: 'candidate/13',
              ref: 'origin/candidate/13',
              reason: 'origin/candidate/13: the open candidate',
              warning: null,
            },
            hotfix: {
              branch: 'main',
              ref: 'origin/main',
              reason: 'origin/main: a hotfix',
              warning: 'the open candidate is unknown: the base is origin/main',
            },
          },
        }),
      ),
    ),
  )

  it.effect("a base that cannot be found is the start's failure, with its message", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Effect.flatMap(Bases, (bases) => bases.project(null, 'new')))
      assert.deepStrictEqual([error._tag, error.message], ['StartFailed', 'no base for a new branch'])
    }).pipe(Effect.provide(over())),
  )
})
