// The time the agents of a round or a reply are given.

import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { type AgentProgress, timerMs } from '../domain/agent.ts'
import type { ReviewConfig } from '../domain/config.ts'

// The deadline of a round or a reply, from now: one for all its asks (a round asks its reviewers,
// then its verifiers). A fiber of the command's scope sleeps on the Clock, then every agent still
// running is stopped, those waiting do not start, and each answer is the reason. An interrupt of
// the command stops them too, as an interrupt: nothing is answered.
export const roundDeadline = Effect.fnUntraced(function* (minutes: number) {
  const passed = yield* Deferred.make<string>()
  yield* Effect.forkScoped(
    Effect.sleep(Duration.millis(timerMs(minutes * 60_000))).pipe(
      Effect.andThen(Deferred.succeed(passed, `the round took longer than ${minutes} minutes`)),
    ),
  )
  return passed
})

// How a round or a reply asks its agents: the project's slots, grace and timeouts, the
// deadline, and what the reporter writes as each agent starts and ends.
export const askingWithin = (
  config: ReviewConfig,
  stop: Deferred.Deferred<string>,
  progress: (event: AgentProgress) => void,
) => ({
  perProvider: config.perProvider,
  optionalGraceMs: config.optionalGraceMinutes * 60_000,
  timeoutMinutes: config.timeoutMinutes,
  stop,
  progress: (event: AgentProgress) => Effect.sync(() => progress(event)),
})
