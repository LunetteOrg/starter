// BasesGit: the Bases port on the base every lntt command resolves (base/base.ts): git's refs and,
// for the open candidate, GitHub.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { localRef, projectBase } from '../../base/base.ts'
import type { Gh } from '../../platform/gh.ts'
import type { Git } from '../../platform/git.ts'
import { Bases } from '../ports/bases.ts'
import { StartFailed } from '../ports/host.ts'

const failed = (error: { message: string }) => new StartFailed({ message: error.message })

export const BasesGit = Layer.effect(Bases)(
  Effect.gen(function* () {
    const context = yield* Effect.context<Git | Gh>()
    return Bases.of({
      given: (name) =>
        localRef(name).pipe(
          Effect.map((ref) => ref ?? name),
          Effect.mapError(failed),
          Effect.provideContext(context),
        ),
      project: (rules, kind) =>
        projectBase(rules, kind).pipe(
          Effect.map((base) => ({ ref: base.ref, said: base.warning ?? `base ${base.reason}` })),
          Effect.mapError(failed),
          Effect.provideContext(context),
        ),
    })
  }),
)
