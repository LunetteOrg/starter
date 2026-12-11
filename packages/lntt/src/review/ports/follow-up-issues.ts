// FollowUpIssues: the issues a finding is followed up by. The adapters: GitHub
// (../adapters/follow-up-issues-github.ts), and a map in memory
// (../adapters/follow-up-issues-memory.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// The tracker did not answer: `said` is the first line of what it printed, '' when nothing.
export class IssueUnread extends Data.TaggedError('IssueUnread')<{ said: string }> {}

export class FollowUpIssues extends Context.Service<
  FollowUpIssues,
  {
    // What a number names in this repository.
    readonly find: (number: number) => Effect.Effect<'issue' | 'pull request' | 'nothing', IssueUnread>
  }
>()('@lntt/lntt/review/FollowUpIssues') {}
