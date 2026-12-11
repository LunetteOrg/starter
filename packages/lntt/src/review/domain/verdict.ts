// The verdict of a finding: which agents check it, what each answered, and what their answers make
// together. A reviewer's answer to the author's reply is read here too.

import { type HeadlessAgent as Agent, agentLabel } from './agent.ts'
import type { FoundFinding } from './finding.ts'

// The verifiers other than the agents that found it. Since an optional verifier may be
// stopped before it answers, at least one required verifier always checks it: the
// finders among them when no other required one is listed, and the whole pool when
// nothing else is left, since a finding left unverified would pass for checked.
export function verifiersFor(found: FoundFinding, pool: Agent[]): Agent[] {
  const finders = new Set(found.foundBy.map((b) => b.agent))
  const others = pool.filter((agent) => !finders.has(agentLabel(agent)))
  if (others.length === 0) return pool
  if (others.some((agent) => !agent.optional)) return others
  return [...others, ...pool.filter((agent) => !agent.optional && finders.has(agentLabel(agent)))]
}

export type VerifierOutcome = 'confirmed' | 'refuted' | 'undecided'

// The first word decides, whatever markdown wraps it, and the proof may follow it on the
// same line (`refuted: a.ts:2 guards it`); anything else is undecided.
function firstWord(text: string): { word: string; rest: string } {
  const m = /^[^a-z]*([a-z]+)\b[^a-z0-9`(]*([\s\S]*)$/i.exec(text.trim())
  return m ? { word: (m[1] as string).toLowerCase(), rest: (m[2] as string).trim() } : { word: '', rest: '' }
}

export function parseOutcome(text: string): { outcome: VerifierOutcome; proof: string } {
  const { word, rest } = firstWord(text)
  if (word === 'confirmed' || word === 'refuted' || word === 'undecided') return { outcome: word, proof: rest }
  return { outcome: 'undecided', proof: text.trim() }
}

export function verdict(outcomes: VerifierOutcome[]): VerifierOutcome {
  if (outcomes.length > 0 && outcomes.every((o) => o === 'confirmed')) return 'confirmed'
  if (outcomes.length > 0 && outcomes.every((o) => o === 'refuted')) return 'refuted'
  return 'undecided'
}

export function parseWithdrawal(text: string): { withdrawn: boolean; reason: string } {
  const { word, rest } = firstWord(text)
  return { withdrawn: word === 'withdrawn', reason: rest || text.trim() }
}

export interface VerifierProof {
  by: string
  outcome: VerifierOutcome
  proof: string
  // The verifier did not answer: its proof is the error, and it has no say in the verdict.
  failed?: true
}

export type ReviewVerdict = VerifierOutcome | 'unverified' | 'withdrawn'

export interface CheckedFinding extends FoundFinding {
  verdict: ReviewVerdict
  proofs: VerifierProof[]
  // The author's last answer through `lntt review reply`, and whether its reviewers
  // withdrew the finding: a kept finding stays open with the answer it got.
  reply?: { answer: string; withdrawn: boolean }
}
