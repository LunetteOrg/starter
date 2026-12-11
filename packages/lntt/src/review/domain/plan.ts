// What a round is about to do, as `--plan` and every round print it before the agents start.

import { reviewWarnings } from '../../config/domain/review-rounds.ts'
import { agentLabel, type HeadlessAgent } from './agent.ts'
import type { ReviewConfig, ReviewLens } from './config.ts'
import type { RoundRange } from './round.ts'
import { destinations } from './view.ts'

export interface RoundPlan {
  readonly config: ReviewConfig
  readonly range: RoundRange
  readonly head: string
  readonly files: string[]
  readonly lenses: [string, ReviewLens][]
  // The areas of lntt check whose results the lenses named after them read.
  readonly areas: string[]
  readonly pastLimit: boolean
}

// Every agent the round may ask: the reviewers of its lenses, then the verifiers.
export const plannedAgents = ({ config, lenses }: Pick<RoundPlan, 'config' | 'lenses'>): HeadlessAgent[] => [
  ...lenses.flatMap(([, lens]) => lens.with),
  ...(config.verify?.with ?? []),
]

export function planText(plan: RoundPlan): string {
  const { config, range, head, files, lenses, areas, pastLimit } = plan
  const { verify } = config
  return [
    `round ${range.round}, ${range.reason}: ${range.from}..${head}, ${files.length} files`,
    ...lenses.map(([name, lens]) => `  ${name}: ${lens.with.map(agentLabel).join(', ')}`),
    `  verify ${verify ? `${verify.severities.join(', ')}: ${verify.with.map(agentLabel).join(', ')}` : 'off'}`,
    ...(areas.length > 0 ? [`  before the reviewers: ${areas.map((a) => `lntt check ${a}`).join(', ')}`] : []),
    ...(pastLimit
      ? [`  limit: round ${range.round} would pass delivery.review.maxRounds (${config.maxRounds}): it will not start`]
      : []),
    `  the diff goes to: ${destinations(plannedAgents(plan))}`,
    ...reviewWarnings(config).map((warning) => `  warning: ${warning}`),
  ].join('\n')
}
