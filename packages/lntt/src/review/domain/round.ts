// One round of a review: the range it reads, what it found, and the commit the next one reads after.

import type { FoundFinding, Severity } from './finding.ts'
import type { CheckedFinding } from './verdict.ts'

export interface AgentFailure {
  lens: string
  agent: string
  error: string
  // The whole reply of a reviewer whose reply could not be used.
  reply?: string
}

// A lens whose reply had finding lines that could not be read: the readable ones are in
// the round, these are not, and the person or the child reads them.
export interface PartialLens {
  lens: string
  agent: string
  lines: string[]
  reply: string
}

export interface RoundResult {
  round: number
  base: string
  head: string
  scope: string
  lenses: string[]
  // Confirmed, undecided and unverified findings: what the author acts on.
  findings: CheckedFinding[]
  refuted: CheckedFinding[]
  // Agents that did not answer: a failure keeps the round from being clean.
  failed: AgentFailure[]
  // Lenses with finding lines that could not be read: the round is not clean until they
  // are read, but the lens did answer.
  partial: PartialLens[]
  // Optional agents that did not answer, or whose reply had lines that could not be
  // read: reported, never blocking.
  skipped: AgentFailure[]
  // Fresh findings that repeat one the ledger closed, on a line that did not change:
  // shown with the entry's text, never verified, never blocking. The match is by place,
  // not by wording: the author reads each against `closedWhat`.
  closed: (FoundFinding & { closedBy: string; closedWhat: string })[]
  // Fresh findings marked pre-existing, on a line the branch did not write: never
  // verified, never blocking, in the ledger as they are found and open until a reply ends them.
  preexisting: FoundFinding[]
  // The severities the author's word alone does not end (./endings.ts): a warning up to
  // delivery.review.warningRounds, a blocker always.
  blocking: Severity[]
  cost: number | null
  // Every token the round's agents took, where they report it.
  tokens: number | null
  // The agents asked in the round whose answer reported no tokens, or no cost: a failed
  // answer reports neither.
  noTokens: string[]
  noUsd: string[]
}

export interface RoundRange {
  round: number
  from: string
  whole: boolean
  reason: string
}

// The commit the next round reads after: this head, unless a required agent failed or a
// lens left a line unread, when the next round reads the same range again. An optional
// agent that did not answer is in `skipped` and moves it like any answer.
export function reviewedAfter(result: RoundResult, previous: string | null, head: string): string | null {
  return result.failed.length > 0 || result.partial.length > 0 ? previous : head
}
