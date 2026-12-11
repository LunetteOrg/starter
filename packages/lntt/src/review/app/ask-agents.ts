// The agents asked at once: the reviewers and verifiers of a round, the reviewers a reply resumes, and
// whatever calls the library's askAll (docs/adr/effect-in-lntt.md): a slot per provider, each answer
// in its question's place, the optional agents stopped a grace after the others answered, every agent
// stopped when the caller says so (the round's deadline). An agent stopped or interrupted is released
// before askAll goes on: its fiber is interrupted, and an interrupt waits for its finalizers.

import * as Clock from 'effect/Clock'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Semaphore from 'effect/Semaphore'
import {
  type HeadlessAgent as Agent,
  type AgentAnswer,
  type AgentProgress,
  type AgentQuestion,
  providerOf,
  timerMs,
} from '../domain/agent.ts'
import { AgentFailed, Agents } from '../ports/agents.ts'

export interface AskOptions {
  // How many agents of one provider run at once; the rest wait their turn.
  readonly perProvider?: number
  // How long optional agents may go on once every required agent has answered; then they
  // are stopped, and those still waiting never start. Without it, they are awaited.
  readonly optionalGraceMs?: number
  // How long each agent may run; then it is released and its answer is the timeout.
  readonly timeoutMinutes?: number
  // Done with a reason when every agent must stop, required ones too: those running are
  // released, those waiting never start, and each answer is the reason. A Deferred, so that
  // one already done is seen before any agent starts.
  readonly stop?: Deferred.Deferred<string>
  // Each start, when the agent starts, and each end.
  readonly progress?: (event: AgentProgress) => Effect.Effect<void>
}

// One agent's answer: a failure in its place, never a failure of askAll.
const answerOf = (q: AgentQuestion, timeoutMinutes: number | undefined) =>
  Effect.gen(function* () {
    const asked = (yield* Agents).ask(q)
    const reply = yield* timeoutMinutes === undefined
      ? asked
      : asked.pipe(
          Effect.timeoutOrElse({
            duration: Duration.millis(timerMs(timeoutMinutes * 60_000)),
            orElse: () => Effect.fail(new AgentFailed({ message: `timed out after ${timeoutMinutes} minutes` })),
          }),
        )
    return { ok: true, reply } as AgentAnswer
  }).pipe(Effect.catch((error) => Effect.succeed<AgentAnswer>({ ok: false, error: error.message })))

// Every question runs as soon as its provider has a free slot; each answer stays in its
// question's place.
export const askAll = Effect.fnUntraced(function* (questions: AgentQuestion[], options: AskOptions = {}) {
  const progress = options.progress ?? (() => Effect.void)
  const limit = options.perProvider ?? Number.POSITIVE_INFINITY
  // Optional agents queue apart: a slow one never holds a required agent's turn.
  const slotOf = (agent: Agent) => `${providerOf(agent)}${agent.optional ? ' (optional)' : ''}`
  const slots = new Map<string, Semaphore.Semaphore>()
  for (const q of questions) if (!slots.has(slotOf(q.agent))) slots.set(slotOf(q.agent), yield* Semaphore.make(limit))
  // Done with the reason the agents stop: every one, or the optional ones.
  const all = options.stop ?? (yield* Deferred.make<string>())
  const optionals = yield* Deferred.make<string>()
  const required = questions.filter((q) => !q.agent.optional).length
  let answered = 0
  const grace = options.optionalGraceMs

  const ask = (q: AgentQuestion, index: number) =>
    Effect.gen(function* () {
      const label = q.label ?? q.agent.kind
      const optional = q.agent.optional === true
      const stops = optional ? Effect.raceFirst(Deferred.await(all), Deferred.await(optionals)) : Deferred.await(all)
      const stopped = () => Deferred.isDoneUnsafe(all) || (optional && Deferred.isDoneUnsafe(optionals))
      const answer = yield* (slots.get(slotOf(q.agent)) as Semaphore.Semaphore).withPermits(1)(
        Effect.gen(function* () {
          if (stopped()) {
            const reason = yield* stops
            const answer: AgentAnswer = { ok: false, error: reason }
            yield* progress({ type: 'end', index, label, optional, answer, ms: 0 })
            return answer
          }
          const started = yield* Clock.currentTimeMillis
          yield* progress({ type: 'start', index, label, optional })
          // The agent in a fiber of this scope: a stop interrupts it, and the interrupt waits
          // for its release.
          const running = yield* Effect.forkScoped(answerOf(q, options.timeoutMinutes))
          const first = yield* Effect.raceFirst(
            Fiber.join(running),
            Effect.map(stops, (reason) => ({ stopped: reason })),
          )
          let answer: AgentAnswer
          if ('stopped' in first) {
            yield* Fiber.interrupt(running)
            answer = { ok: false, error: first.stopped }
          } else answer = first
          const ms = (yield* Clock.currentTimeMillis) - started
          yield* progress({ type: 'end', index, label, optional, answer, ms })
          return answer
        }).pipe(Effect.scoped),
      )
      if (!optional && ++answered === required && grace !== undefined) {
        const reason = `stopped: the other agents answered ${Math.round(grace / 1000)}s before`
        yield* Effect.forkScoped(
          Effect.sleep(Duration.millis(timerMs(grace))).pipe(Effect.andThen(Deferred.succeed(optionals, reason))),
        )
      }
      return answer
    })

  return yield* Effect.forEach(questions, ask, { concurrency: 'unbounded' })
}, Effect.scoped)
