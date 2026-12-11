// A finding of a review: what a reviewer says of a line, who said it, and the one list the replies
// of a round make.

import { agentLabel, type HeadlessAgent } from './agent.ts'

export type Severity = 'blocker' | 'warning' | 'note'
export const SEVERITIES: Severity[] = ['blocker', 'warning', 'note']

export interface Finding {
  severity: Severity
  path: string | null
  line: number | null
  what: string
  action: string
  // Marked `[pre-existing]` after the severity: a line the change did not touch, which the
  // change does not contradict. lntt keeps the mark only on a line the branch left untouched.
  preexisting?: true
}

export interface FoundBy {
  lens: string
  agent: string
  session: string | null
}

export interface FoundFinding extends Finding {
  id: string
  foundBy: FoundBy[]
  // What its line reads on the head, from lntt check cite; null for a file without a line.
  cited?: string | null
  // The head of the round that found it; absent in a state written before it was kept.
  head?: string
}

export interface ReviewedLens {
  lens: string
  agent: HeadlessAgent
  session: string | null
  findings: Finding[]
}

// One finding per anchor, at the highest severity any reviewer gave it, with every
// reviewer that found it; findings without an anchor stay apart. Pre-existing only when
// every reviewer that found it marked it so. Ordered by severity, then place; numbered in
// that order, after `after` (the last id of earlier rounds).
export function mergeFindings(reviewed: ReviewedLens[], after = 0): FoundFinding[] {
  const byAnchor = new Map<string, Omit<FoundFinding, 'id'>>()
  let loose = 0
  for (const r of reviewed) {
    for (const f of r.findings) {
      const key = f.path === null ? `loose ${loose++}` : `${f.path}:${f.line ?? ''}`
      const by = { lens: r.lens, agent: agentLabel(r.agent), session: r.session }
      const seen = byAnchor.get(key)
      if (!seen) {
        byAnchor.set(key, { ...f, foundBy: [by] })
        continue
      }
      seen.foundBy.push(by)
      if (!f.preexisting) delete seen.preexisting
      if (SEVERITIES.indexOf(f.severity) < SEVERITIES.indexOf(seen.severity)) {
        Object.assign(seen, { severity: f.severity, what: f.what, action: f.action })
      }
    }
  }
  return [...byAnchor.values()]
    .sort(
      (a, b) =>
        SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
        (a.path ?? '~').localeCompare(b.path ?? '~') ||
        (a.line ?? 0) - (b.line ?? 0),
    )
    .map((f, i) => ({ id: `f${after + i + 1}`, ...f }))
}

export function anchorOf(f: Pick<Finding, 'path' | 'line'>): string {
  return f.path === null ? '(no anchor)' : f.line === null ? f.path : `${f.path}:${f.line}`
}
