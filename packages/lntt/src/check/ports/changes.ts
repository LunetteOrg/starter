// Changes: what a branch changes from a base, as the checks read it. `attrs` is the ref the
// vendored marking of .gitattributes is read from, the base when absent. The adapters are
// ../adapters/git.ts (ChangesGit) and ../adapters/memory.ts (ChangesMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { Touched } from '../domain/diff.ts'
import type { CheckFailed } from './project-tree.ts'

export class Changes extends Context.Service<
  Changes,
  {
    // The files the branch changes from its merge base with `base`; null when they cannot be told
    // (the ref does not resolve, or has no history in common).
    readonly files: (root: string, base: string, attrs?: string) => Effect.Effect<Touched[] | null>
    // The lines each file gains from `base` to the working tree, a new file whole.
    readonly lines: (root: string, base: string, attrs?: string) => Effect.Effect<Map<string, Set<number>>, CheckFailed>
  }
>()('@lntt/lntt/check/Changes') {}
