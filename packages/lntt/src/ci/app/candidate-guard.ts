// `lntt ci candidate --guard`: the `candidate guard` check on the event's pull request, or on
// --pr's. It writes nothing and asks the repository only for --pr; a pull request that does not
// belong on the base is an error annotation.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import { guardDecision, type HandledPullRequest, pullRequestNumber } from '../domain/candidate.ts'
import type { CandidateConfig } from '../domain/candidate-config.ts'
import { CandidateRepository } from '../ports/candidate-repository.ts'
import { Trigger, TriggerMissing } from '../ports/trigger.ts'

const namedPullRequest = Effect.fnUntraced(function* (pr: string) {
  const number = yield* Effect.fromResult(pullRequestNumber(pr))
  const repository = yield* CandidateRepository
  return yield* repository.pullRequest({ repo: yield* repository.repository, number })
})

const eventPullRequest = Effect.gen(function* () {
  const event = yield* Effect.flatMap(Trigger, (trigger) => trigger.event)
  if (event === null)
    return yield* new TriggerMissing({
      message: '--guard without --pr reads the pull request from GITHUB_EVENT_PATH',
    })
  if (event.kind !== 'pull-request')
    return yield* new TriggerMissing({ message: '--guard runs on a pull_request event' })
  return event.pr
})

// Whether the pull request passes.
export const guard = Effect.fnUntraced(function* (config: CandidateConfig, asked: string | undefined) {
  const pr: HandledPullRequest = yield* asked === undefined ? eventPullRequest : namedPullRequest(asked)
  const { pass, reason } = guardDecision(config, pr)
  yield* Console.log(
    pass ? `candidate guard: #${pr.number} passes: ${reason}.` : `::error title=Not on the candidate::${reason}`,
  )
  return pass
})
