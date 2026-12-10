// How a finding ends (docs/adr/review-agents.md): which findings of a branch are open, who can end
// each one, when a round is clean, and the lines a pull request body takes. Values alone: no I/O
// and no Effect. What ended a finding is in the branch's ledger; a finding with no entry there, or
// with one that leaves it open, is open.

import type { Checked, Closed, Found, RoundResult, Severity } from '../review.ts'

// A finding still open: one of the last round, or an entry of the ledger that did not end it.
export type Open = (Checked | Found | Closed) & { preexisting?: true }

// The outcomes that leave a finding open: a pre-existing one as a round finds it, and the notes and
// warnings an older lntt closed as "accepted open".
const OPEN: Closed['outcome'][] = ['pre-existing', 'accepted']
export const isEnded = (c: Closed): boolean => !OPEN.includes(c.outcome)
export const isPreexisting = (c: Closed): boolean => c.outcome === 'pre-existing' || c.preexisting === true

const marked = <F extends Found | Closed>(f: F): F & { preexisting: true } => ({ ...f, preexisting: true })

// Every open finding of a branch, from its last round and its ledger: the round's own, then the
// ledger's, then the pre-existing ones a round that failed kept out of the ledger.
export function openFindings(result: Pick<RoundResult, 'findings' | 'preexisting'>, closed: Closed[]): Open[] {
  const ended = new Set(closed.filter(isEnded).map((c) => c.id))
  const own: Open[] = result.findings.filter((f) => f.verdict !== 'withdrawn' && !ended.has(f.id))
  const ids = new Set(own.map((f) => f.id))
  const kept = closed.filter((c) => !isEnded(c) && !ids.has(c.id))
  const known = new Set(closed.map((c) => c.id))
  return [
    ...own,
    ...kept.map((c) => (isPreexisting(c) ? marked(c) : c)),
    ...(result.preexisting ?? []).filter((f) => !known.has(f.id)).map(marked),
  ]
}

// A round is clean when it left nothing open, whatever its severity, and no reviewer or verifier
// failed or was read in part.
export function roundClean(result: RoundResult, closed: Closed[] = []): boolean {
  return openFindings(result, closed).length === 0 && result.failed.length === 0 && result.partial.length === 0
}

// A finding the author's word alone does not end: one of the round at a blocking severity. A
// pre-existing finding, and an entry of an older ledger, never is.
export function isBlocking(f: Open, blocking: Severity[]): boolean {
  return !f.preexisting && 'verdict' in f && blocking.includes(f.severity)
}

// What `lntt review reply` is given for a finding: an answer, that it is fixed, the issue that
// follows it up, or the reason a person decided to drop it.
export type Reply =
  | { kind: 'answer'; text: string }
  | { kind: 'fixed' }
  | { kind: 'issue'; issue: number }
  | { kind: 'decided'; reason: string }

// How a finding ends by a reply: what its ledger entry says.
export type Ending = Pick<Closed, 'commit' | 'reason' | 'issue' | 'decided'> & {
  outcome: 'fixed' | 'dropped' | 'followed-up'
}

// On one line, as the body and the prompts print it.
const line = (text: string): string => text.trim().replace(/\s+/g, ' ')

// What a reply does to an open finding: it ends it, asks its reviewers, or is refused. A blocking
// finding ends by its reviewers' withdrawal, by the next round's verifiers, or by a person; any
// other by the author's word. `head`: the commit the branch is at.
export function replyTo(
  f: Open,
  reply: Reply,
  blocking: Severity[],
  head: string,
): { end: Ending } | { ask: string } | { refused: string } {
  const blocks = isBlocking(f, blocking)
  switch (reply.kind) {
    case 'answer':
      return blocks ? { ask: reply.text } : { end: { outcome: 'dropped', reason: line(reply.text) } }
    case 'fixed':
      if (blocks) return { refused: `${f.id} is a blocking ${f.severity}: the next round says whether it is fixed` }
      if (f.head === head) return { refused: `${f.id}: no commit since the round that found it` }
      return { end: { outcome: 'fixed', commit: head } }
    case 'issue':
      return { end: { outcome: 'followed-up', issue: reply.issue, ...(blocks ? { decided: true as const } : {}) } }
    case 'decided':
      return { end: { outcome: 'dropped', reason: line(reply.reason), decided: true } }
  }
}

// The ledger with `f` ended: its entry replaces the one it had.
export function endings(closed: Closed[], f: Open, round: number, end: Ending): Closed[] {
  const { id, severity, path, line, what } = f
  const cited = typeof f.cited === 'string' ? f.cited : null
  return [
    ...closed.filter((c) => c.id !== id),
    { id, round, severity, path, line, what, cited, ...(f.preexisting ? { preexisting: true as const } : {}), ...end },
  ]
}

const person = (c: Closed): string => (c.decided ? ' (decided by a person)' : '')

function ended(c: Closed): string {
  if (c.outcome === 'fixed') return `fixed: ${c.commit}`
  if (c.outcome === 'followed-up') return `followed up: #${c.issue}${person(c)}`
  if (c.outcome === 'refuted') return `dropped: ${line(c.reason ?? '')} (withdrawn by its reviewers)`
  return `dropped: ${c.reason}${person(c)}`
}

// The findings a pull request body lists (`lntt review status --body`), one line each, in the order
// of their ids: the dropped, the followed up and the pre-existing, with how each ended, and what is
// still open, which `lntt check body` refuses (src/check/domain/body.ts reads these lines). A finding
// of the change that was fixed is in its commits, and one the verifiers refuted was never one.
export function bodyLines(result: Pick<RoundResult, 'findings' | 'preexisting'>, closed: Closed[]): string[] {
  const listed = closed.filter(
    (c) =>
      isEnded(c) &&
      (isPreexisting(c) ||
        c.outcome === 'dropped' ||
        c.outcome === 'followed-up' ||
        (c.outcome === 'refuted' && c.reason !== undefined)),
  )
  const number = (f: { id: string }) => Number(f.id.slice(1)) || 0
  return [
    ...listed.map((c) => ({ f: c as Open, preexisting: isPreexisting(c), end: ended(c) })),
    ...openFindings(result, closed).map((f) => ({ f, preexisting: f.preexisting === true, end: 'open' })),
  ]
    .sort((a, b) => number(a.f) - number(b.f))
    .map(({ f, preexisting, end }) => {
      const place = f.path === null ? '(no anchor)' : `\`${f.path}${f.line === null ? '' : `:${f.line}`}\``
      return `- ${f.id} [${f.severity}]${preexisting ? ' [pre-existing]' : ''} ${place} — ${line(f.what)} — ${end}`
    })
}
