// The `delivery.candidate` section of .agents/config.*, from the configuration's data: without it
// the project has no candidate.

import { type ReadyRules, readyRules } from '../../board/domain/ready.ts'
import { CANDIDATE_STATUS } from '../../config/domain/defaults.ts'
import { retrospectiveBlock, retrospectiveRules } from '../../pull-request/domain/retrospective.ts'
import { type Automated, automatedEntries } from '../../sync/domain/automated.ts'

export interface CandidateConfig {
  // The branch candidates merge into (main).
  base: string
  // The candidate branch prefix: `candidate/` gives candidate/1, candidate/2, …
  prefix: string
  // A pull request whose branch starts with `prefix` or that carries `label` stays on
  // the base.
  hotfix: { prefix: string; label: string }
  // The board statuses the automation sets: `inRelease` when a pull request is squashed
  // into a candidate, `done` when the candidate merges.
  status: { inRelease: string; done: string }
  // The empty retrospective block (`lntt pr block`): the comment a new candidate opens
  // with, which `lntt retro add` fills as the batch goes.
  retrospective: string
  // The bots' pull requests (delivery.automated): they stay on the base.
  automated: Automated[]
  // The Ready check run on the candidate's merge; none when the project has no board.
  ready?: ReadyRules
}

// delivery.candidate of the configuration's data with its defaults, or null when the project has no
// candidate.
export function candidateConfigOf(config: Record<string, unknown>): CandidateConfig | null {
  const section = (config.delivery as { candidate?: Partial<CandidateConfig> & { prefix: string } } | undefined)
    ?.candidate
  if (!section) return null
  const ready = readyRules(config)
  return {
    base: section.base ?? 'main',
    prefix: section.prefix,
    hotfix: { prefix: section.hotfix?.prefix ?? 'hotfix/', label: section.hotfix?.label ?? 'hotfix' },
    status: { ...CANDIDATE_STATUS, ...section.status },
    retrospective: retrospectiveBlock(retrospectiveRules(config)),
    automated: automatedEntries(config),
    ...(ready ? { ready } : {}),
  }
}
