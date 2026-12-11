// The findings a branch already closed, as the reviewers and the verifiers read them.

import { anchorOf, type FoundFinding } from '../domain/finding.ts'
import { type ClosedFinding, isPreexisting } from '../domain/ledger.ts'

function closedLine(c: ClosedFinding): string {
  const why =
    c.outcome === 'fixed'
      ? `fixed on ${c.commit}`
      : c.outcome === 'refuted'
        ? `refuted: ${c.proof}`
        : c.outcome === 'dropped'
          ? `dropped: ${c.reason}`
          : c.outcome === 'followed-up'
            ? `followed up by issue #${c.issue}`
            : c.outcome === 'pre-existing'
              ? `pre-existing: ${c.reason}; reported again only if the change now contradicts it`
              : `known and open: ${c.reason}`
  return `- ${c.id} (${c.severity}) \`${anchorOf(c)}\` — ${c.what} — ${why}`
}

// The reviewers read the entries on the files of the change, and those with no anchor:
// a closed finding elsewhere is not one they could report again.
export function closedSection(ledger: ClosedFinding[] | undefined, files: string[]): string {
  const mine = (ledger ?? []).filter((c) => c.path === null || files.includes(c.path))
  if (mine.length === 0) return ''
  return [
    '## Findings this branch already closed',
    '',
    'Earlier rounds closed these. Do not report one again unless the code it cites changed',
    'since; a finding on an unchanged line that repeats one of them is dropped.',
    '',
    ...mine.map(closedLine),
    '',
  ].join('\n')
}

// The verifier reads what was closed on the finding's file only, the pre-existing entries
// left out: a finding they reach is one the reviewer says the change now contradicts.
export function closedForVerifier(found: FoundFinding, ledger: ClosedFinding[] | undefined): string {
  const mine = (ledger ?? []).filter((c) => c.path !== null && c.path === found.path && !isPreexisting(c))
  if (mine.length === 0) return ''
  return [
    'Findings this branch already closed on that file. One that the finding repeats on code',
    'that did not change since is a reason to refute it, with the entry as the proof:',
    '',
    ...mine.map(closedLine),
    '',
  ].join('\n')
}
