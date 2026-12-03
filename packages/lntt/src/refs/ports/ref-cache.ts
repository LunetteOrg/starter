// RefCache: the titles found in the last day, kept as text (../domain/refs.ts reads and merges
// it). The adapters are ../adapters/cache-files.ts (RefCacheFiles, a file in the git directory)
// and ../adapters/memory.ts (RefCacheMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'

export class RefCache extends Context.Service<
  RefCache,
  {
    // The cache's text (null when there is none yet), or null when there is no place to keep one:
    // outside a repository nothing is looked up.
    readonly read: Effect.Effect<{ text: string | null } | null>
    // The cache replaced with what `merge` makes of the text it holds just before. A write that
    // fails is let go: its entries are only asked again.
    readonly write: (merge: (text: string | null) => string) => Effect.Effect<void>
  }
>()('@lntt/lntt/refs/RefCache') {}
