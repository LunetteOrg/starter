// Coordinator mode's rules: the model of each role, the gate on starting a child, the children a
// person approved. Plain functions; the briefs are ./brief.ts, the approved list is kept by the
// Approvals port (../ports/approvals.ts).

import type { Agent } from './agent.ts'

export const SIZES = ['XS', 'S', 'M', 'L', 'XL'] as const
export type Size = (typeof SIZES)[number]
export type Gate = 'propose' | 'free'

// An agent as the configuration names it: each field optional.
export interface StartAgent {
  kind?: string
  model?: string
  effort?: string
}

interface CoordinatorSection {
  gate?: Gate
  models?: { coordinator?: StartAgent; children?: Partial<Record<Size, StartAgent>> }
}

export type Config = { coordinator?: CoordinatorSection }

export function gateOf(config: Config): Gate {
  return config.coordinator?.gate ?? 'propose'
}

// The agent a role runs on: the configuration's entry for the role (a child's by Size), each field
// overridden by what the command line gave.
export function agentFor(
  config: Config,
  who: { role: 'coordinator' } | { role: 'child'; size?: string },
  given: Partial<Agent>,
): Agent {
  const models = config.coordinator?.models
  let configured: StartAgent | undefined
  if (who.role === 'coordinator') configured = models?.coordinator
  else if (who.size !== undefined) {
    if (!(SIZES as readonly string[]).includes(who.size)) {
      throw new Error(`--size is ${SIZES.slice(0, -1).join(', ')} or ${SIZES.at(-1)}, not ${who.size}`)
    }
    configured = models?.children?.[who.size as Size]
  }
  const merged = { ...configured, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) }
  const { kind = 'claude', model, effort } = merged as StartAgent
  return { kind, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}

// A proposal is approved by an answer that is one of these words: "yes, but not #84" approves
// nothing.
export function isApproval(answer: string): boolean {
  return /^\s*(approve|approved|yes|ok)[.!]?\s*$/i.test(answer)
}

// The issues a list holds: one number a line, anything else skipped (a hand-edited CRLF file too).
export const approvedIn = (text: string): Set<number> =>
  new Set(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^[1-9]\d*$/.test(line))
      .map(Number),
  )

// A theme's name: a slug, as the branch of its coordinator and the file of its approved list take it.
export const THEME = /^[a-z0-9]+(-[a-z0-9]+)*$/
