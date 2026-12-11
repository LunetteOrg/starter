// The agents of the library's caller: its Spawn runs each command line and gives its stdout, and an
// interrupt aborts it through the signal. Whether a CLI is there is the Spawn's to say: the problems
// are what cannot be made read-only.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { AgentFailed, Agents } from '../ports/agents.ts'
import { headlessInvocation, type Invocation, parseReply, unmakeable } from './agent-cli.ts'

// Starts one invocation in the working directory and resolves with its stdout; rejects
// when the process fails, outlives the timeout, or the signal stops it.
export type Spawn = (invocation: Invocation, signal?: AbortSignal) => Promise<string>

export const AgentsSpawn = (spawn: Spawn) =>
  Layer.succeed(Agents)(
    Agents.of({
      ask: ({ agent, prompt, session }) =>
        Effect.gen(function* () {
          const invocation = yield* Effect.fromResult(headlessInvocation(agent, prompt, session))
          const stdout = yield* Effect.tryPromise({
            try: (signal) => spawn(invocation, signal),
            catch: (cause) => new AgentFailed({ message: cause instanceof Error ? cause.message : String(cause) }),
          })
          return yield* Effect.fromResult(parseReply(agent.kind, stdout))
        }),
      problems: (agents) => Effect.sync(() => agents.flatMap(unmakeable)),
    }),
  )
