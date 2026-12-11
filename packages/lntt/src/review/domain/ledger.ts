// The findings of a branch that ended, or that stay known and open: the ledger lntt review keeps next
// to the branch's state.

import { type FoundFinding, SEVERITIES, type Severity } from './finding.ts'
import type { RoundResult } from './round.ts'
import type { CheckedFinding } from './verdict.ts'

// A finding in the ledger lntt review keeps next to the branch's state, with how it ended: fixed
// (a finding carried from an earlier round that the verifiers refuted on a later head, or one the
// author declared fixed), refuted (with the proof; with the reason too when its reviewers withdrew
// it), dropped (with the reason) or followed up by an issue. A pre-existing finding (on a line the
// change did not touch) enters as the round finds it and stays open until one of those replaces its
// entry. `accepted` is what an older lntt wrote for a note or a warning left open: still open. Every
// round's reviewers read the ledger, its verifiers all but the pre-existing entries.
export interface ClosedFinding {
  id: string
  round: number
  severity: Severity
  path: string | null
  line: number | null
  what: string
  // What its line read when it was closed: while it reads the same, the finding is closed.
  cited: string | null
  outcome: 'fixed' | 'refuted' | 'dropped' | 'followed-up' | 'pre-existing' | 'accepted'
  // fixed: the commit that fixes it, or the head the verifiers read; refuted: the proof; dropped,
  // pre-existing, accepted and withdrawn by its reviewers: the reason; followed up: the issue.
  commit?: string
  proof?: string
  reason?: string
  issue?: number
  // A person decided it, not the author alone.
  decided?: true
  // It was found pre-existing, however it ended.
  preexisting?: true
  // The head of the round that found it, on an entry still open.
  head?: string
}

export interface ClosedLedger {
  branch: string
  closed: ClosedFinding[]
}

// The outcomes that leave a finding open: a pre-existing one as a round finds it, and the notes and
// warnings an older lntt closed as "accepted open".
const OPEN: ClosedFinding['outcome'][] = ['pre-existing', 'accepted']
export const isEnded = (c: ClosedFinding): boolean => !OPEN.includes(c.outcome)
export const isPreexisting = (c: ClosedFinding): boolean => c.outcome === 'pre-existing' || c.preexisting === true

export function closedEntry(
  f: FoundFinding,
  round: number,
  outcome: ClosedFinding['outcome'],
  why: { commit?: string; proof?: string; reason?: string },
): ClosedFinding {
  return {
    id: f.id,
    round,
    severity: f.severity,
    path: f.path,
    line: f.line,
    what: f.what,
    cited: typeof f.cited === 'string' ? f.cited : null,
    outcome,
    ...why,
    ...(outcome === 'pre-existing' && f.head !== undefined ? { head: f.head } : {}),
  }
}

function proofText(f: CheckedFinding): string {
  return f.proofs.map((p) => `${p.by}: ${p.proof}`).join('; ')
}

// What a round adds to the ledger it read: its refuted findings (fixed when carried from an
// earlier round), and its pre-existing ones, open until a reply ends them. Every other finding stays
// open in the state, and ends by a later round or by a reply (./endings.ts). The caller
// closes only a round with no failure: what a failed round found is read again.
export function closeRound(ledger: ClosedFinding[], result: RoundResult, open: CheckedFinding[]): ClosedFinding[] {
  const known = new Set(ledger.map((c) => c.id))
  const carried = new Set(open.map((f) => f.id))
  const closed: ClosedFinding[] = []
  for (const f of result.refuted) {
    if (known.has(f.id)) continue
    closed.push(
      carried.has(f.id)
        ? closedEntry(f, result.round, 'fixed', { commit: result.head })
        : closedEntry(f, result.round, 'refuted', { proof: proofText(f) }),
    )
  }
  for (const f of result.preexisting ?? []) {
    if (known.has(f.id)) continue
    closed.push(closedEntry(f, result.round, 'pre-existing', { reason: PREEXISTING }))
  }
  return [...ledger, ...closed]
}

const PREEXISTING = 'on a line the change did not touch'

// The closed finding a fresh one repeats: the same place, a line that reads as it did
// when it was closed, a severity no higher. By place, not by wording: a reviewer words
// the same finding differently every round. A fixed one is never repeated: its line
// changed, or the fix went away and the finding is new again. A pre-existing one is
// repeated only by a finding marked pre-existing too: one without the mark says the change
// now contradicts it, and is verified.
export function repeats(f: FoundFinding, ledger: ClosedFinding[]): ClosedFinding | undefined {
  if (f.path === null || f.line === null || typeof f.cited !== 'string') return undefined
  return ledger.find(
    (c) =>
      c.outcome !== 'fixed' &&
      (!isPreexisting(c) || f.preexisting === true) &&
      c.path === f.path &&
      c.line === f.line &&
      c.cited === f.cited &&
      SEVERITIES.indexOf(f.severity) >= SEVERITIES.indexOf(c.severity),
  )
}
