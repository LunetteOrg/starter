// The candidate automation for a spec of its steps (src/ci/app/steps/): its ports in memory and the
// lines it prints. Not published: tsconfig.build.json leaves src/testing/ out.

import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ReadyBoardMemory } from '../board/adapters/ready-board-memory.ts'
import {
  CandidateBoardMemory,
  CandidateRepositoryMemory,
  type CandidateRepositoryStart,
  HistoryMemory,
  type HistoryStart,
} from '../ci/adapters/candidate-memory.ts'
import type { CandidateRun } from '../ci/app/steps/run.ts'
import type { CandidateConfig } from '../ci/domain/candidate-config.ts'

export const candidateConfig: CandidateConfig = {
  base: 'main',
  prefix: 'candidate/',
  hotfix: { prefix: 'hotfix/', label: 'hotfix' },
  status: { inRelease: 'In release', done: 'Done' },
  retrospective: '## 🔁 Retro\n<!-- retro:start -->\n- **Friction:**\n<!-- retro:end -->\n',
  automated: [{ author: 'dependabot[bot]', branch: 'dependabot/', runs: 'after-approval', ci: 'full' }],
}

// Each port from its start; without one, no board is reachable and the history is empty.
export interface AutomationStart {
  repository?: CandidateRepositoryStart
  boards?: Parameters<typeof CandidateBoardMemory>[0]
  ready?: Parameters<typeof ReadyBoardMemory>[0]
  history?: HistoryStart
  config?: CandidateConfig
}

export function automation(start: AutomationStart = {}) {
  const repository = CandidateRepositoryMemory(start.repository)
  const boards = CandidateBoardMemory(start.boards ?? null)
  const ready = ReadyBoardMemory(start.ready ?? null)
  const history = HistoryMemory(start.history)
  const lines: string[] = []
  const layer = Layer.mergeAll(repository.layer, boards.layer, ready.layer, history.layer)
  const run: CandidateRun = { repo: 'o/r', config: start.config ?? candidateConfig, clone: true }
  return {
    repository,
    boards,
    ready,
    history,
    lines,
    run,
    // The calls that wrote, in order.
    writes: () => repository.asked.filter((call) => /^(create|retarget|edit|comment on|close) /.test(call)),
    pullRequest: (number: number) => {
      const found = repository.pullRequests.find((pr) => pr.number === number)
      if (!found) throw new Error(`no pull request ${number}`)
      return found
    },
    issue: (number: number) => {
      const found = repository.issues.find((issue) => issue.number === number)
      if (!found) throw new Error(`no issue ${number}`)
      return found
    },
    // A step over these ports, its lines kept.
    on: <A, E, R>(step: Effect.Effect<A, E, R>) =>
      step.pipe(
        Effect.provide(layer),
        Effect.provideService(Console.Console, { ...console, log: (line: string) => void lines.push(line) }),
      ),
  }
}
