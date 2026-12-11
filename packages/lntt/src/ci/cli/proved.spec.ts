import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { CliTest } from '../../testing/cli.ts'
import {
  CandidateRepositoryMemory,
  HistoryMemory,
  ProvedRunsMemory,
  type ProvedRunsStart,
  TriggerMemory,
} from '../adapters/candidate-memory.ts'
import { ci } from './ci.ts'
import { ProvedLayer } from './proved.ts'

const SHA = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const BEFORE = 'c'.repeat(40)
const TREE = 'f'.repeat(40)

// A push that rebase-merged #7, up to date with main, whose CI is green on its head.
const GREEN: ProvedRunsStart = {
  pullRequests: {
    [SHA]: [{ number: 7, merged_at: '2026-10-27T10:00:00Z', base: { ref: 'main' }, head: { sha: HEAD } }],
  },
  trees: { [SHA]: TREE, [HEAD]: TREE },
  compared: { [`${BEFORE}...${HEAD}`]: 'ahead' },
  runs: {
    [HEAD]: [{ id: 11, event: 'pull_request', status: 'completed', conclusion: 'success', html_url: 'https://run/11' }],
  },
  jobs: { 11: [{ name: 'ci', conclusion: 'success', steps: [] }] },
}

// What a push run in Actions says of itself.
const PUSH_RUN = { commit: SHA, branch: 'main', workflow: 'ci.yml', before: BEFORE, annotated: true }

const lntt = (
  args: string[],
  world: { runs?: ProvedRunsStart; trigger?: Parameters<typeof TriggerMemory>[0]; head?: string } = {},
) => {
  const runs = ProvedRunsMemory(world.runs ?? GREEN)
  const layer = Layer.mergeAll(
    runs.layer,
    CandidateRepositoryMemory().layer,
    HistoryMemory({ head: world.head ?? null }).layer,
    TriggerMemory(world.trigger),
  )
  return Effect.gen(function* () {
    const failure = yield* Effect.flip(Command.runWith(ci, { version: 'test' })(['proved', ...args])).pipe(
      Effect.option,
    )
    const error = failure._tag === 'Some' ? failure.value : null
    const usage = error !== null && CliError.isCliError(error)
    const message = error === null || usage ? '' : error.message
    return {
      code: error === null ? 0 : usage ? 2 : 1,
      out: (yield* TestConsole.logLines).join('\n'),
      err: [...(yield* TestConsole.errorLines), ...(message === '' ? [] : [message])].join('\n'),
      asked: runs.asked,
    }
  }).pipe(
    Effect.provideService(ProvedLayer, layer),
    Effect.provide(Layer.mergeAll(CliTest, TestConsole.layer), { local: true }),
  )
}

describe('lntt ci proved', () => {
  it.effect('in a push run, a proved tree exits 0 with a notice naming the run that proves it', () =>
    Effect.gen(function* () {
      const { code, out } = yield* lntt(['--job', 'ci'], { trigger: PUSH_RUN })
      assert.strictEqual(code, 0)
      assert.match(out, /^::notice title=Tree already proved::proved: .*#7.*https:\/\/run\/11$/)
    }),
  )

  it.effect('from a terminal the options name the push, with no annotation', () =>
    Effect.gen(function* () {
      const push = ['--workflow', 'ci.yml', '--sha', SHA, '--before', BEFORE, '--branch', 'main']
      const { code, out } = yield* lntt(['--job', 'ci', ...push])
      assert.strictEqual(code, 0)
      assert.match(out, /^proved: /)
    }),
  )

  it.effect('the options go before what the run says of itself', () =>
    Effect.gen(function* () {
      const options = ['--sha', 'd'.repeat(40), '--workflow', 'other.yml', '--branch', 'next']
      const { code, asked } = yield* lntt(['--job', 'ci', ...options], { trigger: PUSH_RUN })
      assert.strictEqual(code, 1)
      assert.deepStrictEqual(asked, [`pull requests of ${'d'.repeat(40)}`])
    }),
  )

  it.effect('each option goes before what the run says, down to the run that proves', () =>
    Effect.gen(function* () {
      const options = ['--before', BEFORE, '--branch', 'main', '--workflow', 'ci.yml']
      const other = { ...PUSH_RUN, before: 'e'.repeat(40), branch: 'next', workflow: 'other.yml' }
      const { code, asked } = yield* lntt(['--job', 'ci', ...options], { trigger: other })
      assert.strictEqual(code, 0)
      assert.include(asked, `compare ${BEFORE}...${HEAD}`)
      assert.include(asked, `runs of ci.yml on ${HEAD}`)
    }),
  )

  it.effect('every job named must be green, and the step in each', () =>
    Effect.gen(function* () {
      const two = yield* lntt(['--job', 'ci', '--job', 'e2e'], { trigger: PUSH_RUN })
      assert.strictEqual(two.code, 1)
      assert.match(two.out, /with ci, e2e green$/)
      const step = yield* lntt(['--job', 'ci', '--step', 'Full CI'], { trigger: PUSH_RUN })
      assert.strictEqual(step.code, 1)
      assert.match(step.out, /green, step Full CI$/)
    }),
  )

  it.effect('an answer that did not come is not proved: exit 1, the reason in the annotation of a full run', () =>
    Effect.gen(function* () {
      const { code, out, err } = yield* lntt(['--job', 'ci'], { runs: {}, trigger: PUSH_RUN })
      assert.strictEqual(code, 1)
      assert.strictEqual(out, `::notice title=Full run::not proved: pull requests of ${SHA}: no answer`)
      assert.strictEqual(err, '')
    }),
  )

  it.effect('from a terminal the sha is the commit here; with no push there is no previous tip', () =>
    Effect.gen(function* () {
      const args = ['--job', 'ci', '--workflow', 'ci.yml', '--branch', 'main']
      const here = yield* lntt(args, { head: SHA })
      assert.strictEqual(here.code, 1)
      assert.strictEqual(here.out, 'not proved: no previous tip of main to compare with')
      const nowhere = yield* lntt(args)
      assert.deepStrictEqual([nowhere.code, nowhere.out, nowhere.err], [1, '', 'lntt ci: no HEAD'])
    }),
  )

  it.effect('no job, or no workflow outside a run, is a usage error', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* lntt(['--workflow', 'ci.yml'])).code, 2)
      const { code, err, asked } = yield* lntt(['--job', 'ci'])
      assert.strictEqual(code, 2)
      assert.strictEqual(err, 'lntt ci: --workflow names the workflow file, outside Actions')
      assert.deepStrictEqual(asked, [])
    }),
  )
})
