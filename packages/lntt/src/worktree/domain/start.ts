// What `lntt worktree start` hands a host for each issue, what the host gives back, and who the
// agent reports to. Plain types and rules: the use case is ../app/start.ts.

import type { Started as Marker } from '../../messages/domain/rules.ts'
import type { Agent, WorktreeHost } from './agent.ts'

export interface Start {
  // Null for a coordinator's own worktree, which is on no issue.
  issue: number | null
  title: string
  branch: string
  base: string
  // The agent to launch, or null to leave it to the person.
  agent: Agent | null
  // The main checkout: plain git and Herdr put worktrees under <root>/.worktrees/.
  root: string
  brief: string
  // The coordinator's worktree, as the host selects it. Orca draws the lineage from it; Herdr and
  // plain git have none, and the child reaches its coordinator through the mailbox.
  parent?: string
}

export interface Started {
  host: WorktreeHost
  issue: number | null
  branch: string
  path: string | null
  // How to reach the agent: Orca's terminal handle or dispatch id, Herdr's agent name or pane.
  agent: string | null
  // The coordinator's worktree, for a child started under one.
  parent?: string
}

// Who the agent started on a branch reports to, for `lntt review` at its limit: a coordinator to
// the orchestrator, a child of a theme to its coordinator, a plain issue to the orchestrator, and
// so is a child of a theme that has no coordinator.
export function marker(job: Start, coordinator: boolean, theme: string | undefined, coordinated: boolean): Marker {
  if (coordinator) return { branch: job.branch, issue: null, to: 'orchestrator', theme: theme as string }
  if (theme && coordinated) return { branch: job.branch, issue: job.issue, to: 'coordinator', theme }
  return { branch: job.branch, issue: job.issue, to: 'orchestrator' }
}

// A command as the CLI parsed it: its flags checked, the context file read. The host is the Host
// the command runs on.
export interface StartCommand {
  issues: number[]
  given: Partial<Agent>
  noAgent: boolean
  base?: string
  prompt?: string
  coordinator: boolean
  theme?: string
  approve: number[]
  parent?: string
  context?: string
  size?: string
  workflow: boolean
  // How often the gate's wait looks for the orchestrator's answer.
  pollMs: number
}
