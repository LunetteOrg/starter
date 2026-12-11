// The command lines of the agents, headless and read-only, and what each prints: claude and
// opencode. What an agent cannot be asked, and an output that is no answer, is an AgentFailed.

import * as Result from 'effect/Result'
import type { Agent } from '../../worktree/domain/agent.ts'
import { type AgentReply, agentLabel } from '../domain/agent.ts'
import { AgentFailed } from '../ports/agents.ts'

export interface Invocation {
  command: string
  args: string[]
  env: Record<string, string>
  // The prompt, written to stdin.
  stdin: string
}

// claude: only the read tools, and no MCP server (the machine's servers can send mail
// or write to other services). opencode: an inline agent, read by a standalone server
// only, that denies every tool and allows the read ones back, so a tool opencode adds
// (or one this list would forget, as `write` or `question`) is denied too. Both take the
// prompt on stdin: a diff does not fit an argument.
const CLAUDE_READ_ONLY = ['--tools', 'Read,Grep,Glob', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}']
const OPENCODE_AGENT = 'lntt-readonly'
const OPENCODE_PERMISSION = { '*': 'deny', read: 'allow', grep: 'allow', glob: 'allow', list: 'allow' }

function invocationOf(agent: Agent, prompt: string, session?: string): Invocation {
  if (agent.kind === 'claude') {
    const args = ['-p', '--output-format', 'json', ...CLAUDE_READ_ONLY]
    if (agent.model) args.push('--model', agent.model)
    if (agent.effort) args.push('--effort', agent.effort)
    if (session) args.push('--resume', session)
    return { command: 'claude', args, env: {}, stdin: prompt }
  }
  if (agent.kind === 'opencode') {
    if (agent.effort) throw new Error('opencode takes no effort from the command line; drop it from the reviewer')
    if (agent.model && !/^[\w.:-]+\/[\w.:/#-]+$/.test(agent.model)) {
      throw new Error(`opencode model ${agent.model} is not provider/model`)
    }
    const config = { agent: { [OPENCODE_AGENT]: { mode: 'primary', permission: OPENCODE_PERMISSION } } }
    const args = ['run', '--standalone', '--agent', OPENCODE_AGENT, '--format', 'json']
    if (agent.model) args.push('-m', agent.model)
    if (session) args.push('-s', session)
    return { command: 'opencode', args, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) }, stdin: prompt }
  }
  throw new Error(`${agent.kind} has no read-only headless mode here; the agents are claude, opencode`)
}

function json<T>(kind: string, text: string, what: string): T {
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`${kind} printed ${what}: ${text.trim().slice(0, 200)}`)
  }
}

function replyOf(kind: string, stdout: string): AgentReply {
  if (kind === 'claude') {
    const out = json<{
      result?: string
      session_id?: string
      is_error?: boolean
      total_cost_usd?: number
      usage?: Record<string, unknown>
    }>(kind, stdout, 'no JSON')
    if (out.is_error) throw new Error(out.result ?? 'claude failed')
    if (typeof out.result !== 'string') throw new Error('claude gave no result')
    const u = out.usage
    const tokens = u
      ? ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']
          .map((k) => (typeof u[k] === 'number' ? (u[k] as number) : 0))
          .reduce((a, b) => a + b, 0)
      : null
    return { text: out.result, session: out.session_id ?? null, cost: out.total_cost_usd ?? null, tokens }
  }
  // opencode: one JSON event per line; the answer is the text of the last message.
  const events = stdout
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) =>
      json<{
        type: string
        sessionID?: string
        part?: {
          messageID?: string
          type?: string
          text?: string
          tokens?: { input?: number; output?: number; reasoning?: number; cache?: { read?: number; write?: number } }
        }
        error?: { message?: string }
      }>(kind, line, 'a line that is not JSON'),
    )
  const error = events.find((e) => e.type === 'error')
  if (error) throw new Error(error.error?.message ?? 'opencode failed')
  const texts = events.filter((e) => e.type === 'text' && typeof e.part?.text === 'string')
  const last = texts.at(-1)?.part?.messageID
  if (!last) throw new Error('opencode gave no reply')
  const text = texts
    .filter((e) => e.part?.messageID === last)
    .map((e) => e.part?.text)
    .join('\n')
  // opencode reports each step's tokens; the answer took their sum.
  const steps = events.filter((e) => e.type === 'step_finish' && e.part?.tokens)
  const tokens =
    steps.length === 0
      ? null
      : steps
          .map(({ part }) => {
            const t = part?.tokens ?? {}
            return (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0)
          })
          .reduce((a, b) => a + b, 0)
  return { text, session: events.find((e) => e.sessionID)?.sessionID ?? null, cost: null, tokens }
}

const failed = (cause: unknown) => new AgentFailed({ message: cause instanceof Error ? cause.message : String(cause) })

export const headlessInvocation = (
  agent: Agent,
  prompt: string,
  session?: string,
): Result.Result<Invocation, AgentFailed> =>
  Result.try({ try: () => invocationOf(agent, prompt, session), catch: failed })

export const parseReply = (kind: string, stdout: string): Result.Result<AgentReply, AgentFailed> =>
  Result.try({ try: () => replyOf(kind, stdout), catch: failed })

// Why an agent cannot be asked read-only: none, or its line.
export function unmakeable(agent: Agent): string[] {
  const invocation = headlessInvocation(agent, '')
  return Result.isFailure(invocation) ? [`${agentLabel(agent)}: ${invocation.failure.message}`] : []
}
