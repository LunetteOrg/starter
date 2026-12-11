// Trigger: what started this run of `lntt ci`, when a CI provider did: the event with its pull
// request or its push, and what the provider says of the commit. From a terminal it has none of it.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { HandledPullRequest } from '../domain/candidate.ts'

// The event could not be read.
export class TriggerUnread extends Data.TaggedError('TriggerUnread')<{ message: string }> {}

// The run has no event, or not one the command can act on: its arguments must say it, a usage error.
export class TriggerMissing extends Data.TaggedError('TriggerMissing')<{ message: string }> {}

export type TriggerEvent =
  | { readonly kind: 'pull-request'; readonly action: string; readonly pr: HandledPullRequest }
  // Any other event: the ref it is about, and what a line calls it.
  | { readonly kind: 'other'; readonly ref: string; readonly name: string }

export class Trigger extends Context.Service<
  Trigger,
  {
    // The event; null when nothing started this run but a person.
    readonly event: Effect.Effect<TriggerEvent | null, TriggerUnread>
    // The tip the branch had before this push; '' when there is none to read.
    readonly before: Effect.Effect<string>
    // The commit, the branch and the workflow file of this run, when the provider names them.
    readonly commit: string | undefined
    readonly branch: string | undefined
    readonly workflow: string | undefined
    // Whether the provider reads annotations from the output.
    readonly annotated: boolean
  }
>()('@lntt/lntt/ci/Trigger') {}
