// What the round past delivery.review.maxRounds says instead of starting: what is still open, for the
// person who decides, on the terminal and to whom the branch reports to.

import type { ReviewConfig } from './config.ts'
import { reviewCost } from './cost.ts'
import { type OpenFinding, openFindings } from './endings.ts'
import type { ClosedFinding } from './ledger.ts'
import type { ReviewState } from './state.ts'
import { anchor, legacyRounds } from './view.ts'

const kind = (f: OpenFinding) =>
  `${f.severity}, ${f.preexisting ? 'pre-existing' : 'verdict' in f ? f.verdict : 'known'}`

// `own` is the branch's state, `closed` its closed findings, `round` the one that does not start.
export function roundLimitReport(
  own: ReviewState | null,
  branch: string,
  round: number,
  { maxRounds }: Pick<ReviewConfig, 'maxRounds'>,
  closed: ClosedFinding[],
) {
  const allowed = own?.allowed ?? 0
  const open = own ? openFindings(own.result, closed) : []
  const failed = own?.result.failed ?? []
  const listed = [...open.map((f) => `${f.id} (${kind(f)})`), ...failed.map((f) => `${f.lens} · ${f.agent} failed`)]
  const still = listed.length === 0 ? 'nothing' : listed.join(', ')
  const cost = reviewCost(own?.rounds ?? [], legacyRounds(own))
  const passing = `round ${round} would pass delivery.review.maxRounds (${maxRounds})${allowed > 0 ? ` and ${allowed} allowed` : ''}`
  const details = open.map(
    (f) => `- ${f.id} [${kind(f)}] ${anchor(f)} — ${f.what}${'action' in f && f.action ? ` — ${f.action}` : ''}`,
  )
  return {
    allowed,
    open: open.length,
    failed: failed.length,
    lines: [
      `limit: ${passing} on ${branch}; still open: ${still}`,
      'the person decides: more rounds for this branch (pnpm exec lntt review allow <rounds>), or how each open finding ends (pnpm exec lntt review reply <finding> --issue <n> or --decided "<reason>")',
      `branch total: ${cost.line}`,
    ],
    // The open findings in full, so the answer needs nothing else.
    message: (issue: number | null) =>
      [
        `${issue === null ? '' : `#${issue} `}${branch}: lntt review limit, ${passing}; still open: ${still}; decide: pnpm exec lntt review allow <rounds>, or how each open finding ends (an issue that follows it up, or the reason to drop it)`,
        '',
        `review cost: ${cost.line}`,
        ...(details.length > 0 ? ['', ...details] : []),
      ].join('\n'),
  }
}
