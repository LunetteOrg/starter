import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, GhError } from '../../platform/gh.ts'
import { type NotProved, ProvedRuns } from '../ports/proved-runs.ts'
import { ProvedRunsGitHub } from './proved-runs-github.ts'

// GitHub's REST API answering `answers` by path; a path it does not have is refused.
const github = (answers: Record<string, unknown>) =>
  ProvedRunsGitHub.pipe(
    Layer.provide(
      Gh.over((args, { write } = {}) =>
        !write && args[0] === 'api' && args.length === 2 && (args[1] as string) in answers
          ? Effect.succeed(JSON.stringify(answers[args[1] as string]))
          : Effect.fail(new GhError({ args, output: 'HTTP 404' })),
      ),
    ),
  )

const PATHS = {
  pulls: 'repos/o/r/commits/s/pulls',
  commit: 'repos/o/r/git/commits/s',
  compare: 'repos/o/r/compare/b...h',
  runs: 'repos/o/r/actions/workflows/ci.yml/runs?head_sha=h&per_page=100',
  jobs: 'repos/o/r/actions/runs/11/jobs?per_page=100',
}

// Every read, over an answer.
const all = Effect.map(ProvedRuns, (runs): Effect.Effect<unknown, NotProved>[] => [
  runs.pullRequestsOf({ repo: 'o/r', sha: 's' }),
  runs.treeOf({ repo: 'o/r', sha: 's' }),
  runs.compare({ repo: 'o/r', base: 'b', head: 'h' }),
  runs.runsOn({ repo: 'o/r', workflow: 'ci.yml', sha: 'h' }),
  runs.jobsOf({ repo: 'o/r', run: 11 }),
])

describe('ProvedRunsGitHub', () => {
  it.effect('each read is one GET of the REST API, its list or its field', () =>
    Effect.gen(function* () {
      const answers = {
        [PATHS.pulls]: [{ number: 7 }],
        [PATHS.commit]: { tree: { sha: 't' } },
        [PATHS.compare]: { status: 'ahead' },
        [PATHS.runs]: { workflow_runs: [{ id: 11 }] },
        [PATHS.jobs]: { jobs: [{ name: 'ci' }] },
      }
      const read = yield* Effect.flatMap(all, (reads) => Effect.all(reads)).pipe(Effect.provide(github(answers)))
      assert.deepStrictEqual(read, [[{ number: 7 }], 't', 'ahead', [{ id: 11 }], [{ name: 'ci' }]])
      const noTree = yield* Effect.flatMap(all, (reads) => reads[1] as Effect.Effect<unknown, NotProved>).pipe(
        Effect.provide(github({ [PATHS.commit]: { tree: null } })),
      )
      assert.strictEqual(noTree, undefined)
    }),
  )

  it.effect('a page of another shape, or a call refused, is not proved, naming the call', () =>
    Effect.gen(function* () {
      const flipped = Effect.flatMap(all, (reads) => Effect.all(reads.map(Effect.flip)))
      for (const { message } of yield* flipped.pipe(Effect.provide(github({}))))
        assert.match(message, /^gh api repos\/o\/r\/.* failed: HTTP 404$/)
      const shapeless = github({ [PATHS.pulls]: {}, [PATHS.runs]: {}, [PATHS.jobs]: {} })
      const [pulls, , , runs, jobs] = yield* flipped.pipe(Effect.provide(shapeless))
      for (const error of [pulls, runs, jobs]) assert.match(error?.message ?? '', /an answer of another shape: \{\}$/)
    }),
  )
})
