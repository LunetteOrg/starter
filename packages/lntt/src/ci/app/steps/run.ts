// One run of the candidate automation, as every step takes it.

import type { CandidateConfig } from '../../domain/candidate-config.ts'

export interface CandidateRun {
  readonly repo: string
  readonly config: CandidateConfig
  // Whether the run has the local clone to follow the base with: without it the follow step does
  // nothing.
  readonly clone: boolean
}
