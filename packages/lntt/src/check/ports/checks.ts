// Checks: the areas of lntt check a lens of lntt review is named after, as `lntt review` reads
// them. ../live.ts gives it over the area's use case (../app/lenses.ts); ChecksMemory
// (../adapters/memory.ts) answers given results.

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { Area } from '../domain/areas.ts'
import type { CheckFailed } from './project-tree.ts'

// What a round reads: the project, the commit it reads from (`base`) and the merge base whose
// .gitattributes mark the vendored paths (`attrs`).
export interface LensOptions {
  root: string
  data: Record<string, unknown>
  base: string
  attrs: string
}

export class Checks extends Context.Service<
  Checks,
  {
    // Each area's results, as the lines `lntt check --json` prints. A round runs no test: `touched`
    // places the lines from the imports, never by coverage.
    readonly lenses: (areas: Area[], options: LensOptions) => Effect.Effect<Record<string, string>, CheckFailed>
  }
>()('@lntt/lntt/check/Checks') {}
