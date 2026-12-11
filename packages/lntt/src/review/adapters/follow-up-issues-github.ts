// The issues a finding is followed up by, on GitHub, where a pull request has a number too.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh } from '../../platform/gh.ts'
import { FollowUpIssues, IssueUnread } from '../ports/follow-up-issues.ts'

export const FollowUpIssuesGitHub = Layer.effect(FollowUpIssues)(
  Effect.map(Gh, (gh) =>
    FollowUpIssues.of({
      find: (number) =>
        gh.issueLink({ repo: '{owner}/{repo}', number }).pipe(
          Effect.map(({ url }) => (/\/pull\/\d+$/.test(url) ? ('pull request' as const) : ('issue' as const))),
          Effect.catch((error) =>
            /HTTP 404/.test(error.output)
              ? Effect.succeed('nothing' as const)
              : Effect.fail(new IssueUnread({ said: error.output.trim().split('\n')[0] ?? '' })),
          ),
        ),
    }),
  ),
)
