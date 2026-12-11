// The review as a script runs it: the agents asked over the caller's own Spawn, one round over the
// caller's asks, and the functions whose refusal a script catches as an Error. What needs Effect's
// runtime is in ./review-runtime.ts, loaded when it is called.

import * as Result from 'effect/Result'
import * as cli from '../review/adapters/agent-cli.ts'
import type { Spawn } from '../review/adapters/agents-spawn.ts'
import type { AgentAnswer, AgentProgress, AgentQuestion, AgentReply } from '../review/domain/agent.ts'
import * as config from '../review/domain/config.ts'
import type { PromptTemplates } from '../review/domain/prompt-templates.ts'
import type { RoundRange, RoundResult } from '../review/domain/round.ts'
import type { CheckedFinding } from '../review/domain/verdict.ts'
import type { PromptValues } from '../review/prompts/fill.ts'
import type { Agent } from '../worktree/domain/agent.ts'

const orThrow = <A>(result: Result.Result<A, { message: string }>): A =>
  Result.getOrThrowWith(result, ({ message }) => new Error(message))

// delivery.review over the defaults; a project lens with no brief throws.
export function reviewConfig(data: Record<string, unknown>): config.ReviewConfig {
  return orThrow(config.reviewConfig(data))
}

// The command line that asks an agent, read-only; an agent with no such mode throws.
export function headlessInvocation(agent: Agent, prompt: string, session?: string): cli.Invocation {
  return orThrow(cli.headlessInvocation(agent, prompt, session))
}

// What an agent printed, as its reply; an error, or an output that is no answer, throws.
export function parseReply(kind: string, stdout: string): AgentReply {
  return orThrow(cli.parseReply(kind, stdout))
}

export interface AskOptions {
  // How many agents of one provider run at once; the rest wait their turn. A provider
  // given dozens of sessions at once queues or limits them until they time out.
  perProvider?: number
  // How long optional agents may go on once every other agent has answered; then they
  // are stopped, and those still waiting never start. Without it, they are awaited.
  optionalGraceMs?: number
  // Stops every agent, required ones too, and keeps the waiting ones from starting: the
  // round's own deadline.
  signal?: AbortSignal
}

// Every question runs as soon as its provider has a free slot; each answer stays in its
// question's place. Progress hears each start when the agent starts, and each end.
export async function askAll(
  questions: AgentQuestion[],
  spawn: Spawn,
  progress: (event: AgentProgress) => void = () => {},
  options: AskOptions = {},
): Promise<AgentAnswer[]> {
  const { askWithSpawn } = await import('./review-runtime.ts')
  return askWithSpawn(questions, spawn, progress, options)
}

export type Ask = (questions: AgentQuestion[]) => Promise<AgentAnswer[]>

export interface RoundInput extends Omit<PromptValues, 'templates'> {
  // The texts of the prompts: lntt's own when not given.
  templates?: PromptTemplates
  range: RoundRange
  // The text of a project lens's brief, by its path in the repository.
  readBrief?: (path: string) => string
  // Whether the branch left a line as the base had it (touchedLines on the diff from the
  // merge base): only there does a finding keep its pre-existing mark. Absent: nowhere.
  untouched?: (path: string, line: number) => boolean
  // What a finding's line reads in the working tree, clean at the head (lntt check cite),
  // or what does not exist: the file, or the line.
  cite?: (path: string, line: number | null) => { text: string | null } | { missing: string; what: 'file' | 'line' }
}

// One round, with the asks, the brief and the cited lines of the caller. A brief is read from the
// working directory when no readBrief is given, the templates from lntt when none are.
export async function runRound(
  config: config.ReviewConfig,
  input: RoundInput,
  ask: Ask,
  open: CheckedFinding[] = [],
): Promise<RoundResult> {
  const { runRoundWith } = await import('./review-runtime.ts')
  return runRoundWith(config, input, ask, open)
}
