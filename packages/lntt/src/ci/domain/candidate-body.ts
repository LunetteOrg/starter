// The body of the candidate's pull request: the list of the pull requests merged into it and
// their `Closes` lines, between markers, which the automation rebuilds at every merge.

import { candidateName } from './candidate.ts'
import type { CandidateConfig } from './candidate-config.ts'
import { closingReferences } from './closing-references.ts'

const PRS_START = '<!-- candidate:prs:start -->'

const PRS_END = '<!-- candidate:prs:end -->'

const CLOSES_START = '<!-- candidate:closes:start -->'

const CLOSES_END = '<!-- candidate:closes:end -->'

function between(body: string, start: string, end: string): string[] | null {
  const from = body.indexOf(start)
  const to = body.indexOf(end)
  if (from < 0 || to < from) return null
  return body
    .slice(from + start.length, to)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

function replaceBetween(body: string, start: string, end: string, lines: string[]): string {
  const block = [start, ...lines, end].join('\n')
  const from = body.indexOf(start)
  const to = body.indexOf(end)
  if (from < 0 || to < from) return `${body.trimEnd()}\n\n${block}\n`
  return body.slice(0, from) + block + body.slice(to + end.length)
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function candidateBody(config: CandidateConfig, n: number): string {
  return [
    `${sentence(candidateName(config))} ${n}: pull requests into \`${config.base}\` land here, and merging this pull request brings them to \`${config.base}\` together, one commit each (rebase merge).`,
    'The automation keeps the two lists below up to date at every merge into the candidate (docs/process/delivery.md).',
    '',
    '## Pull requests',
    '',
    PRS_START,
    PRS_END,
    '',
    '## Issues closed on merge',
    '',
    CLOSES_START,
    CLOSES_END,
    '',
  ].join('\n')
}

// The two lists rebuilt from `prs`, in the order given (merge order): `- #<pr> <title>`
// per pull request, then the `Closes <ref>` lines they bring. A line no pull request
// accounts for (written by hand) stays, after the rebuilt ones.
export function recordMerges(
  body: string | null | undefined,
  prs: Array<{ number: number; title: string; closes: string[] }>,
): string {
  let next = body ?? ''
  const isLineOf = (line: string, number: number) => line.startsWith(`- #${number} `) || line === `- #${number}`
  const prLines = prs.map(({ number, title }) => `- #${number} ${title}`.trimEnd())
  const otherPrLines = (between(next, PRS_START, PRS_END) ?? []).filter(
    (line) => !prs.some(({ number }) => isLineOf(line, number)),
  )
  next = replaceBetween(next, PRS_START, PRS_END, [...prLines, ...otherPrLines])
  const closes: string[] = []
  for (const ref of prs.flatMap((pr) => pr.closes)) {
    const line = `Closes ${ref}`
    if (!closes.includes(line)) closes.push(line)
  }
  const otherCloses = (between(next, CLOSES_START, CLOSES_END) ?? []).filter((line) => !closes.includes(line))
  return replaceBetween(next, CLOSES_START, CLOSES_END, [...closes, ...otherCloses])
}

// The closing references of a candidate body: its `Closes` block only, so a title in
// the pull request list (`fix: #12 …`) closes nothing. A body without the block counts
// whole.
export function candidateClosingReferences(body: string | null | undefined): string[] {
  const closes = between(body ?? '', CLOSES_START, CLOSES_END)
  return closingReferences(closes === null ? body : closes.join('\n'))
}
