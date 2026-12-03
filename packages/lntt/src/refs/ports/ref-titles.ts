// RefTitles: where a reference's title comes from, in the refs area's terms
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms): the repository a bare `#N` belongs
// to, what identifies the remotes it was resolved from, and one reference's title and URL. Each
// answer comes in time or not at all: the adapter holds every call to GH_TIMEOUT_MS. The adapters
// are ../adapters/github.ts (RefTitlesGitHub) and ../adapters/memory.ts (RefTitlesMemory).

import * as Context from 'effect/Context'
import type * as Effect from 'effect/Effect'
import type { Why } from '../domain/refs.ts'

export class RefTitles extends Context.Service<
  RefTitles,
  {
    // The remotes the repository is resolved from: '' when there is none, null when they cannot
    // be read. A repository found earlier holds for as long as they read the same.
    readonly remotes: Effect.Effect<string | null>
    // The session's repository (owner/repo, lower case), null when it cannot be told.
    readonly repository: Effect.Effect<string | null>
    // One reference (`owner/repo#N`): its title and URL, or why it has none.
    readonly lookUp: (key: string) => Effect.Effect<{ title: string; url: string } | Why>
  }
>()('@lntt/lntt/refs/RefTitles') {}
