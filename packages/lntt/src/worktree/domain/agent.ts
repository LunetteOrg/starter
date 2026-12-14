// The agent a worktree starts and the host that creates the worktree, as plain rules: the host a
// session runs in, an agent's arguments and its launch line, what a tool's refusal says. The
// library exports them (src/lib/index.ts); the host adapters (../adapters/host-steps.ts) use them.

export type WorktreeHost = 'orca' | 'herdr' | 'git'

type Env = Record<string, string | undefined>

// kind: the agent CLI (claude, codex, opencode, …), as Orca's --agent and Herdr's --kind name it.
// model and effort: left to the agent's own configuration when absent.
export interface Agent {
  kind: string
  model?: string
  effort?: string
}

// The innermost host creates the worktree. Herdr runs inside a terminal, so an Orca terminal can
// hold a Herdr session (both sets of variables present) and never the other way round. Wave and
// Claude desktop create no worktrees: plain git.
export function worktreeHost(env: Env): WorktreeHost {
  if (env.HERDR_ENV === '1') return 'herdr'
  if (env.TERM_PROGRAM === 'Orca' || env.ORCA_WORKTREE_ID) return 'orca'
  return 'git'
}

// Model and effort as each agent CLI takes them on its interactive command line (Herdr, the
// command printed for plain git). What the agent has no flag for is an error: dropping it would
// launch a different agent than the one asked for.
export function agentArgs(agent: Agent): string[] {
  // opencode's model goes through its configuration: shellLaunch.
  if (agent.kind === 'opencode' && !agent.effort) return []
  const args = agent.model ? ['--model', agent.model] : []
  if (!agent.effort) return args
  if (agent.kind === 'claude') return [...args, '--effort', agent.effort]
  if (agent.kind === 'codex') return [...args, '-c', `model_reasoning_effort="${agent.effort}"`]
  throw new Error(`${agent.kind} takes no effort from the command line; drop --effort or set it in its configuration`)
}

// opencode's interface has no model flag; its configuration has one, inline through
// OPENCODE_CONFIG_CONTENT, which only a standalone server reads (the shared background service
// ignores it). Such a start is a shell command, not an executable with arguments. Null for an
// agent that starts with plain arguments.
export function shellLaunch(agent: Agent): string | null {
  if (agent.kind !== 'opencode' || !agent.model) return null
  if (!/^[\w.:-]+\/[\w.:/-]+$/.test(agent.model)) throw new Error(`opencode model ${agent.model} is not provider/model`)
  return `OPENCODE_CONFIG_CONTENT='${JSON.stringify({ model: agent.model })}' opencode --standalone`
}

// A branch name as one path segment: Orca's worktree name, Herdr's label, the folder.
export function flat(branch: string): string {
  return branch.replace(/\//g, '-')
}

// Why a tool refused, for the person: the message Orca writes in its JSON reply, else the last
// lines it printed.
export function toolFailure(command: string, args: string[], stdout: string, stderr: string): string {
  const what = [command, ...args.slice(0, 2)].join(' ')
  try {
    const message = (JSON.parse(stdout) as { error?: { message?: string } }).error?.message
    if (message) return `${what}: ${message}`
  } catch {}
  const tail = `${stdout}\n${stderr}`.trim().split('\n').slice(-3).join(' ').trim()
  return tail ? `${what}: ${tail}` : `${what} failed`
}

// A refusal with the exit code when the tool said nothing of its own.
export function refusal(command: string, args: string[], stdout: string, stderr: string, code: number | string) {
  const why = toolFailure(command, args, stdout, stderr)
  return why.endsWith(' failed') ? `${why} (exit ${code})` : why
}
