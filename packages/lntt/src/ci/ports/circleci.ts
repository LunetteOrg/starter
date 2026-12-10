// The CircleCi port: what CircleCI makes of a configuration.

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { Processed } from '../domain/circleci.ts'
import type { CiFailed } from '../domain/errors.ts'

export class CircleCi extends Context.Service<
  CircleCi,
  {
    // The configuration `text` expanded with these pipeline parameters; `path` names it in an
    // error.
    readonly process: (
      path: string,
      text: string,
      parameters: Record<string, unknown>,
    ) => Effect.Effect<Processed, CiFailed>
  }
>()('@lntt/lntt/ci/CircleCi') {}
