// Agents: the reviewers and verifiers of a review, asked one question each. The adapters: the CLIs
// of claude and opencode, a process each (../adapters/agents-processes.ts), the Spawn of the
// library's caller (../adapters/agents-spawn.ts), and answers in memory (../adapters/agents-memory.ts).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import type { AgentQuestion, AgentReply, HeadlessAgent } from '../domain/agent.ts'

// What kept an agent from answering: it could not start, it failed, or its answer cannot be read.
// Its message is the error of the question's answer.
export class AgentFailed extends Data.TaggedError('AgentFailed')<{ message: string }> {}

export class Agents extends Context.Service<
  Agents,
  {
    // One agent's reply to one question. Interrupted, the agent is released first.
    readonly ask: (question: AgentQuestion) => Effect.Effect<AgentReply, AgentFailed>
    // What keeps each agent from starting, a line each: a CLI that is not installed, or one
    // that cannot be made read-only.
    readonly problems: (agents: HeadlessAgent[]) => Effect.Effect<string[]>
  }
>()('@lntt/lntt/review/Agents') {}
