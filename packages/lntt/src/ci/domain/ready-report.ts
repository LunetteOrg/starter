// What the Ready check did on a candidate's merge, as the comment on the candidate says it.

import type { ReadyRules } from '../../board/domain/ready.ts'

export function readyMarker(candidateBranch: string): string {
  return `<!-- candidate:ready:${candidateBranch} -->`
}

export interface ReadyReport {
  moved: Array<{ number: number; evidence: string }>
  already: Array<{ number: number; evidence: string }>
  left: Array<{ number: number; evidence: string; why: string }>
}

export function readyComment(rules: ReadyRules, candidateBranch: string, report: ReadyReport): string {
  const { initial, ready } = rules.status
  const section = (title: string, lines: string[]) => (lines.length > 0 ? ['', title, '', ...lines] : [])
  return [
    readyMarker(candidateBranch),
    `The merge of \`${candidateBranch}\` closed issues that others were waiting on (the Ready check, docs/process/board.md).`,
    ...section(
      `Moved to ${ready}:`,
      report.moved.map(({ number, evidence }) => `- #${number}: ${evidence}.`),
    ),
    ...section(
      `Already at ${ready}:`,
      report.already.map(({ number, evidence }) => `- #${number}: ${evidence}.`),
    ),
    ...section(
      `Left at ${initial}:`,
      report.left.map(({ number, evidence, why }) => `- #${number}: ${why} (${evidence}).`),
    ),
  ].join('\n')
}
