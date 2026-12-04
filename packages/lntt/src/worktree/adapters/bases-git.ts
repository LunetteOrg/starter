// BasesGit: the Bases port on the base every lntt command resolves (base/base.ts): git's refs and,
// for the open candidate, GitHub.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { localRef, projectBase } from '../../base/base.ts'
import { Gh } from '../../platform/gh.ts'
import { Git } from '../../platform/git.ts'
import { Bases } from '../ports/bases.ts'
import { StartFailed } from '../ports/host.ts'

const failed = (error: { message: string }) => new StartFailed({ message: error.message })

export const BasesGit = Layer.effect(Bases)(
  Effect.gen(function* () {
    const git = yield* Git
    const gh = yield* Gh
    const provided = <A, E>(effect: Effect.Effect<A, E, Git | Gh>) =>
      effect.pipe(Effect.provideService(Git, git), Effect.provideService(Gh, gh))
    return Bases.of({
      given: (name) =>
        provided(localRef(name)).pipe(
          Effect.map((ref) => ref ?? name),
          Effect.mapError(failed),
        ),
      project: (rules, kind) =>
        provided(projectBase(rules, kind)).pipe(
          Effect.map((base) => ({ ref: base.ref, said: base.warning ?? `base ${base.reason}` })),
          Effect.mapError(failed),
        ),
    })
  }),
)
