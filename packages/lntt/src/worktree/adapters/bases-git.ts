// BasesGit: the Bases port on the base every lntt command resolves (the branch area's BranchBase port:
// git's refs and, for the open candidate, GitHub).

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { BranchBase } from '../../branch/ports/branch-base.ts'
import { Bases } from '../ports/bases.ts'
import { StartFailed } from '../ports/host.ts'

const failed = (error: { message: string }) => new StartFailed({ message: error.message })

export const BasesGit = Layer.effect(Bases)(
  Effect.gen(function* () {
    const base = yield* BranchBase
    return Bases.of({
      given: (name) =>
        base.named(name).pipe(
          Effect.map((ref) => ref ?? name),
          Effect.mapError(failed),
        ),
      project: (rules, kind) =>
        base.of(rules, kind).pipe(
          Effect.map((base) => ({ ref: base.ref, said: base.warning ?? `base ${base.reason}` })),
          Effect.mapError(failed),
        ),
    })
  }),
)
