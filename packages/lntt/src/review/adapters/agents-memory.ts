// The agents in memory: `answer` says what each question gets, a reply's text (with a session, a cost
// and tokens of its own when given) or an Error, after the minutes `after` gives it on the Clock. The
// record keeps every question asked, and those whose agent was released before it answered.

import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { AgentQuestion, AgentReply } from '../domain/agent.ts'
import { AgentFailed, Agents } from '../ports/agents.ts'

export interface AgentsState {
  answer?: (question: AgentQuestion) => string | Partial<AgentReply> | Error
  after?: (question: AgentQuestion) => number
  problems?: string[]
}

export function AgentsMemory(state: AgentsState = {}) {
  const { answer = () => 'no findings', after = () => 0 } = state
  const asked: AgentQuestion[] = []
  const released: AgentQuestion[] = []
  const layer = Layer.succeed(Agents)(
    Agents.of({
      ask: (question) =>
        Effect.gen(function* () {
          asked.push(question)
          yield* Effect.sleep(Duration.minutes(after(question)))
          const given = answer(question)
          if (given instanceof Error) return yield* new AgentFailed({ message: given.message })
          return {
            text: '',
            session: 's',
            cost: null,
            tokens: null,
            ...(typeof given === 'string' ? { text: given } : given),
          }
        }).pipe(Effect.onInterrupt(() => Effect.sync(() => released.push(question)))),
      problems: () => Effect.sync(() => state.problems ?? []),
    }),
  )
  return { asked, released, layer }
}
