// Host: the tool that opens a workspace for an issue and starts an agent in it, in the worktree
// area's terms (docs/adr/lntt-architecture.md#ports-in-the-domains-terms). The adapters are
// ../adapters/host.ts (HostOrca, HostHerdr, HostGit: a git worktree and no agent) and
// ../adapters/memory.ts (HostMemory, for the specs); live.ts picks the one the session runs in.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { WorktreeHost } from '../domain/agent.ts'
import type { Start, Started } from '../domain/start.ts'

// What `lntt worktree start` refuses or cannot do: said by its message, exit 1. Every port of the
// start fails with it.
export class StartFailed extends Data.TaggedError('StartFailed')<{ message: string }> {}

export class Host extends Context.Service<
  Host,
  {
    readonly kind: WorktreeHost
    // The workspace of `job` created, its setup run, and its agent started when it has one.
    readonly open: (job: Start) => Effect.Effect<Started, StartFailed>
    // The host's own command by absolute path, which the briefs name; null when there is none.
    readonly cli: Effect.Effect<string | null>
  }
>()('@lntt/lntt/worktree/Host') {}
