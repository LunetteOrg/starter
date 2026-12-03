// RetroThread: where a pull request's retrospective comment lives, in the retro area's terms
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms). The use case (../app/add.ts) finds
// the open candidate, reads a pull request's comments, and adds or rewrites one; it never runs gh.
// The adapters are ../adapters/github.ts (RetroThreadGitHub) and ../adapters/memory.ts
// (RetroThreadMemory, for the specs).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// An expected failure of `lntt retro`, said by its message, exit 1: a refusal the person can act
// on (no label, no open candidate, an item that did not stay in the comment), a configuration that
// does not validate, GitHub failing.
export class RetroFailed extends Data.TaggedError('RetroFailed')<{ message: string }> {}

// A comment of a pull request, by its id.
export interface ThreadComment {
  id: number
  body: string
}

export class RetroThread extends Context.Service<
  RetroThread,
  {
    // The repository of the place the command runs in (owner/repo).
    readonly repository: Effect.Effect<string, RetroFailed>
    // The open pull requests of `repo` into `base` whose branch starts with `prefix`.
    readonly openPullRequests: (query: {
      repo: string
      base: string
      prefix: string
    }) => Effect.Effect<ReadonlyArray<{ number: number; headRefName: string }>, RetroFailed>
    // The comments of pull request `number`, oldest first.
    readonly comments: (query: { repo: string; number: number }) => Effect.Effect<ThreadComment[], RetroFailed>
    // A new comment on pull request `number`.
    readonly comment: (write: { repo: string; number: number; body: string }) => Effect.Effect<void, RetroFailed>
    // Comment `id` rewritten whole.
    readonly update: (write: { repo: string; id: number; body: string }) => Effect.Effect<void, RetroFailed>
  }
>()('@lntt/lntt/retro/RetroThread') {}
