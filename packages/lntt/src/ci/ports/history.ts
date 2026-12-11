// History: how the candidate's work is recorded and published
// (docs/adr/lntt-architecture.md#ports-in-the-domains-terms), in terms that name no command of a
// tool: the lines of work brought here, one replayed on another or joined with it, the result
// published. A dry run does all of it but publishing, which it says.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// The history could not be read or written here; a conflict and a refused publication are answers.
export class HistoryFailed extends Data.TaggedError('HistoryFailed')<{ message: string }> {}

type Run<A> = Effect.Effect<A, HistoryFailed>

// What putting two lines of work together gives: the new head, or the files in conflict.
export type CombinedHistory = { readonly head: string } | { readonly files: string[] }

export class History extends Context.Service<
  History,
  {
    // The commit this copy is at; null before the first one.
    readonly head: Run<string | null>
    // Brings `branches` here as they are published, with their whole past.
    readonly bring: (branches: string[]) => Run<void>
    // Where `branch` was published when it was last brought.
    readonly published: (branch: string) => Run<string>
    readonly has: (commit: string) => Run<boolean>
    // The commits that lead to `head` and are not in `onto`, made again on top of it, one by one.
    readonly replay: (work: { head: string; onto: string }) => Run<CombinedHistory>
    // `head` and `other` joined in one commit that keeps both pasts; `message` is its paragraphs.
    readonly join: (work: { head: string; other: string; message: string[] }) => Run<CombinedHistory>
    // Publishes `head` as `branch`; with `replacing`, only while the branch is still there. Why it
    // was refused, in one line; null when it was published.
    readonly publish: (work: { head: string; branch: string; replacing?: string }) => Run<string | null>
  }
>()('@lntt/lntt/ci/History') {}
