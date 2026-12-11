// An agent of a review, the question it is asked and what it answers.

import type { Agent } from '../../worktree/domain/agent.ts'

// An agent as lntt review lists it: optional when its failure (a free model that times
// out) is reported without failing the round.
export interface HeadlessAgent extends Agent {
  optional?: boolean
}

export function agentLabel(agent: Agent): string {
  return [agent.kind, agent.model, agent.effort ? `(${agent.effort})` : undefined].filter(Boolean).join(' ')
}

// Where the prompt goes: claude's provider, or the provider part of an opencode model.
export function providerOf(agent: Agent): string {
  if (agent.kind === 'claude') return 'anthropic'
  return agent.model?.split('/')[0] ?? agent.kind
}

export interface AgentQuestion {
  agent: HeadlessAgent
  prompt: string
  // A session to resume: the same reviewer, answering the author.
  session?: string
  // How progress names it: `code · claude sonnet`.
  label?: string
}

export interface AgentReply {
  text: string
  session: string | null
  // In USD, when the agent reports it (claude does, opencode does not).
  cost: number | null
  // Every token the answer took: input, cache written and read, output, reasoning.
  tokens: number | null
}

export type AgentAnswer = { ok: true; reply: AgentReply } | { ok: false; error: string }

export type AgentProgress =
  | { type: 'start'; index: number; label: string; optional: boolean }
  | { type: 'end'; index: number; label: string; optional: boolean; answer: AgentAnswer; ms: number }

// setTimeout holds at most 2^31-1 ms (about 24.8 days); a longer delay fires at once.
export function timerMs(ms: number): number {
  return Math.min(Math.max(0, ms), 2 ** 31 - 1)
}
