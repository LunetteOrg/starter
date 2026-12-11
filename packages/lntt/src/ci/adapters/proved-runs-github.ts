// ProvedRunsGitHub: the commits, pull requests and workflow runs `lntt ci proved` reads
// (../ports/proved-runs.ts), on GitHub's REST API through gh.

import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh } from '../../platform/gh.ts'
import type { ProvingJob, ProvingPullRequest, ProvingRun } from '../domain/proved.ts'
import { NotProved, ProvedRuns } from '../ports/proved-runs.ts'
import { ghDocument, listOf } from './gh-answers.ts'

export const ProvedRunsGitHub = Layer.effect(ProvedRuns)(
  Effect.gen(function* () {
    const gh = yield* Gh
    const read = <A, B>(path: string, of: (value: A) => B) =>
      Effect.mapError(ghDocument(gh.run, ['api', path], of), ({ message }) => new NotProved({ message }))
    return ProvedRuns.of({
      pullRequestsOf: ({ repo, sha }) => read(`repos/${repo}/commits/${sha}/pulls`, listOf<ProvingPullRequest | null>),
      treeOf: ({ repo, sha }) =>
        read(`repos/${repo}/git/commits/${sha}`, (c: { tree?: { sha?: unknown } | null }) => c.tree?.sha),
      compare: ({ repo, base, head }) =>
        read(`repos/${repo}/compare/${base}...${head}`, (c: { status: string }) => c.status),
      runsOn: ({ repo, workflow, sha }) =>
        read(
          `repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=100`,
          (page: { workflow_runs: unknown }) => listOf<ProvingRun | null>(page.workflow_runs),
        ),
      jobsOf: ({ repo, run }) =>
        read(`repos/${repo}/actions/runs/${run}/jobs?per_page=100`, (page: { jobs: unknown }) =>
          listOf<ProvingJob | null>(page.jobs),
        ),
    })
  }),
)
