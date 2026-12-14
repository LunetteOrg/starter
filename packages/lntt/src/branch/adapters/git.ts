// CheckoutGit: the Checkout port on git, in the WorkingDir (platform/git.ts). A detached HEAD's
// candidate is the highest `origin/<prefix><n>` pointing at it (the BranchBase port's candidateAtHead).

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Git } from '../../platform/git.ts'
import { BranchBase } from '../ports/branch-base.ts'
import { BranchFailed, Checkout } from '../ports/checkout.ts'

const failed = (error: { message: string }) => new BranchFailed({ message: error.message })

export const CheckoutGit = Layer.effect(Checkout)(
  Effect.gen(function* () {
    const git = yield* Git
    const base = yield* BranchBase
    return Checkout.of({
      current: git.current.pipe(Effect.mapError(failed)),
      candidateAtHead: (prefix) => base.candidateAtHead(prefix).pipe(Effect.mapError(failed)),
      exists: (name) =>
        git.verify(`refs/heads/${name}`).pipe(
          Effect.map((sha) => sha !== null),
          Effect.mapError(failed),
        ),
      rename: (name) => git.renameBranch(name).pipe(Effect.mapError(failed)),
    })
  }),
)
