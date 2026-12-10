// PullRequestsGitHub: the PullRequests port on GitHub, through gh, in the repository gh resolves
// from the WorkingDir.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, type GhError } from '../../platform/gh.ts'
import { CheckFailed } from '../ports/project-tree.ts'
import { PullRequests } from '../ports/pull-requests.ts'

// What gh said, as the command it ran: its first line, or that it printed no JSON.
const cannot = (error: GhError) => {
  const command = `gh ${error.args.join(' ')}`
  if (error.output.startsWith('not JSON')) return new CheckFailed({ message: `${command} printed no JSON` })
  const said = error.output.trim().split('\n')[0]
  return new CheckFailed({ message: `${command} failed${said ? `: ${said}` : ''}` })
}

export const PullRequestsGitHub = Layer.effect(PullRequests)(
  Effect.gen(function* () {
    const gh = yield* Gh
    return PullRequests.of({
      read: (number) => gh.pullRequest(number).pipe(Effect.mapError(cannot)),
      comments: (number) => gh.issueComments({ repo: '{owner}/{repo}', number }).pipe(Effect.mapError(cannot)),
    })
  }),
)
