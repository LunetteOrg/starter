// The comments the candidate automation writes on pull requests and issues, and the markers that
// keep a rerun from writing one twice. Those of the candidate following its base are in
// ./follow.ts, the one of the Ready check in ./ready-report.ts.

import { candidateName, candidateNumber } from './candidate.ts'
import type { CandidateConfig } from './candidate-config.ts'

// The comment a new candidate opens with: the batch's retrospective block, empty, filled
// with `lntt retro add` as friction is met and checked by `lntt check body` before the
// candidate is marked ready. The automation never rewrites it, unlike the body.
export function retrospectiveComment(config: CandidateConfig): string {
  return [
    `The retrospective of this ${candidateName(config)}: the friction that belongs to the batch and to no single pull request, appended as it is met with \`pnpm exec lntt retro add --label <label> "<one sentence>"\` (the \`retrospective\` skill). Every label holds a value or none before the ${candidateName(config)} is marked ready (\`pnpm exec lntt check body --pr <n>\`).`,
    '',
    config.retrospective,
  ].join('\n')
}

export function announceMarker(candidateBranch: string): string {
  return `<!-- candidate:${candidateBranch} -->`
}

export function announceComment(
  config: CandidateConfig,
  { candidateBranch, candidatePr }: { candidateBranch: string; candidatePr: number },
): string {
  return [
    announceMarker(candidateBranch),
    `The merge of ${candidateName(config)} ${candidateNumber(config, candidateBranch)} (#${candidatePr}) will close this issue: the work is on \`${candidateBranch}\` and reaches \`${config.base}\` with it (docs/process/delivery.md).`,
  ].join('\n')
}

export function isAnnounced(comments: Array<string | null>, candidateBranch: string): boolean {
  const marker = announceMarker(candidateBranch)
  return comments.some((body) => (body ?? '').includes(marker))
}

export function movedComment(
  config: CandidateConfig,
  { number, candidateBranch, candidatePr }: { number: number; candidateBranch: string; candidatePr: number | string },
): string {
  return [
    `This pull request now targets \`${candidateBranch}\`, the open candidate (#${candidatePr}): it reaches \`${config.base}\` with the candidate's merge, which also closes its issues.`,
    '',
    `A hotfix stays on \`${config.base}\`: add the \`${config.hotfix.label}\` label and move it back with \`gh pr edit ${number} --base ${config.base}\` (or name the branch \`${config.hotfix.prefix}…\`). docs/process/delivery.md.`,
  ].join('\n')
}
