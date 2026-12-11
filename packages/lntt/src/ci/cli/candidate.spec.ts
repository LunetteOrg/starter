import { assert, describe, it } from '@effect/vitest'
import * as CliError from 'effect/cli/CliError'
import * as Command from 'effect/cli/Command'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as TestConsole from 'effect/testing/TestConsole'
import { ReadyBoardMemory } from '../../board/adapters/ready-board-memory.ts'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { CliTest } from '../../testing/cli.ts'
import {
  CandidateBoardMemory,
  CandidateRepositoryMemory,
  type CandidateRepositoryStart,
  HistoryMemory,
  type HistoryStart,
  memoryPullRequest,
  TriggerMemory,
} from '../adapters/candidate-memory.ts'
import { CandidateLayer } from './candidate.ts'
import { ci } from './ci.ts'

const CONFIG = { delivery: { candidate: { prefix: 'candidate/' } } }

// Pull request #7 of feat/x into main, open; the candidate open is candidate/4, up to date.
const CANDIDATE = { number: 40, headRef: 'candidate/4' }
const PR = { number: 7, headRef: 'feat/x' }

interface World {
  config?: Record<string, unknown>
  repository?: CandidateRepositoryStart
  history?: HistoryStart
  trigger?: Parameters<typeof TriggerMemory>[0]
}

// `lntt ci candidate <args>` over the memory adapters: its exit code (2 a usage error, 1 another
// failure), what it printed, with the failure's message as src/main.ts prints it, and what the
// repository and the history were asked.
const lntt = (args: string[], world: World = {}) => {
  const repository = CandidateRepositoryMemory({ pullRequests: [CANDIDATE, PR], ...world.repository })
  const history = HistoryMemory(world.history)
  const dryRuns: boolean[] = []
  const layer = Layer.mergeAll(
    repository.layer,
    history.layer,
    CandidateBoardMemory(null).layer,
    ReadyBoardMemory(null).layer,
    TriggerMemory(world.trigger),
    ProjectConfigMemory({ data: world.config ?? CONFIG }).layer,
  )
  return Effect.gen(function* () {
    const failure = yield* Effect.flip(Command.runWith(ci, { version: 'test' })(['candidate', ...args])).pipe(
      Effect.option,
    )
    const error = failure._tag === 'Some' ? failure.value : null
    const usage = error !== null && CliError.isCliError(error)
    const message = error === null || usage ? '' : error.message
    return {
      code: error === null ? 0 : usage ? 2 : 1,
      out: (yield* TestConsole.logLines).map(String),
      err: [...(yield* TestConsole.errorLines), ...(message === '' ? [] : [message])].join('\n'),
      dryRuns,
      repository,
      history,
    }
  }).pipe(
    Effect.provideService(CandidateLayer, ({ dryRun }) => {
      dryRuns.push(dryRun)
      return layer
    }),
    Effect.provide(Layer.mergeAll(CliTest, TestConsole.layer), { local: true }),
  )
}

const pullRequestEvent = (action: string, pr: Parameters<typeof memoryPullRequest>[0] = PR) => ({
  event: { kind: 'pull-request', action, pr: memoryPullRequest(pr) } as const,
})

const PUSH = { event: { kind: 'other', ref: 'refs/heads/main', name: 'refs/heads/main' } as const }

// The base moved by one commit, brought here with the candidate.
const MOVED = {
  repository: { branches: { 'candidate/4': 'old' }, behind: { 'candidate/4': 1 } },
  history: { commits: ['main-sha'], published: { 'candidate/4': 'old' } },
}

describe('lntt ci candidate', () => {
  it.effect('without delivery.candidate it does nothing, with a notice, and asks nothing, --guard included', () =>
    Effect.gen(function* () {
      for (const args of [[], ['--guard'], ['--pr', '7'], ['--follow']]) {
        const { code, out, repository } = yield* lntt(args, { config: {} })
        assert.strictEqual(code, 0)
        assert.deepStrictEqual(out, [
          '::notice::no delivery.candidate in .agents/config: the candidate automation does nothing',
        ])
        assert.deepStrictEqual(repository.asked, [])
      }
    }),
  )

  it.effect('a pull request opened moves onto the open candidate, with the comment that tells it', () =>
    Effect.gen(function* () {
      const { code, out, repository } = yield* lntt([], { trigger: pullRequestEvent('opened') })
      assert.strictEqual(code, 0)
      const moved = repository.pullRequests.find((pr) => pr.number === 7)
      assert.strictEqual(moved?.baseRef, 'candidate/4')
      assert.strictEqual(moved?.comments.length, 1)
      assert.ok(out.some((l) => /^candidate: #7 \(feat\/x → main\): moving it/.test(l)))
    }),
  )

  it.effect('--dry-run reaches the layers, which print the writes; without it they make them', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual((yield* lntt(['--pr', '7', '--dry-run'])).dryRuns, [true])
      assert.deepStrictEqual((yield* lntt(['--pr', '7'])).dryRuns, [false])
    }),
  )

  it.effect('--pr from a terminal: its pull request is handled, and the base is not followed', () =>
    Effect.gen(function* () {
      const { code, out, repository, history } = yield* lntt(['--pr', '7'], MOVED)
      assert.strictEqual(code, 0)
      assert.ok(out.some((l) => /^candidate: follow main: no git client in this run/.test(l)))
      assert.strictEqual(repository.pullRequests.find((pr) => pr.number === 7)?.baseRef, 'candidate/4')
      assert.deepStrictEqual(history.asked, [])
    }),
  )

  it.effect('a merged pull request is closed; the flags replace what was read of it', () =>
    Effect.gen(function* () {
      const said = (args: string[], pr: object = {}) =>
        Effect.map(
          lntt(['--pr', '7', ...args], { repository: { pullRequests: [CANDIDATE, { ...PR, ...pr }] } }),
          ({ out, err }) => `${out.join('\n')}\n${err}`,
        )
      const unmerged = /#7 is not a merge into a candidate, nothing to record\./
      assert.match(yield* said([], { merged: true }), unmerged)
      assert.match(yield* said(['--labels', 'hotfix,x']), /#7 \(feat\/x → main\): it stays/)
      assert.match(yield* said(['--head-ref', 'hotfix/x']), /#7 \(hotfix\/x → main\): it stays/)
      assert.match(yield* said(['--event', 'labeled']), /event labeled, nothing to do\./)
      // Into a candidate: closed is no merge to record, --merged makes it one.
      const into = { baseRef: 'candidate/4' }
      assert.match(yield* said(['--event', 'closed'], into), unmerged)
      assert.match(yield* said(['--event', 'closed', '--merged'], into), /recording in #40 the pull requests merged/)
    }),
  )

  for (const [what, args, trigger] of [
    ['--follow', ['--follow'], undefined],
    ['a push to the base', [], PUSH],
  ] as const) {
    it.effect(`${what} follows the base with the history, and handles no pull request`, () =>
      Effect.gen(function* () {
        const { code, repository, history } = yield* lntt([...args], { ...MOVED, ...(trigger ? { trigger } : {}) })
        assert.strictEqual(code, 0)
        assert.deepStrictEqual(history.asked, [
          'bring main candidate/4',
          'replay old on main-sha',
          'publish old-on-main-sha as candidate/4 replacing old',
        ])
        assert.notOk(repository.asked.some((call) => call.startsWith('retarget')))
      }),
    )
  }

  it.effect('any other event has nothing to do and asks nothing of the pull requests', () =>
    Effect.gen(function* () {
      const other = { event: { kind: 'other', ref: '', name: 'workflow_dispatch' } as const }
      const { code, out, repository } = yield* lntt([], { trigger: other })
      assert.strictEqual(code, 0)
      assert.deepStrictEqual(out, ['candidate: event workflow_dispatch, nothing to do.'])
      assert.deepStrictEqual(repository.asked, ['repository'])
    }),
  )

  it.effect('--guard: the candidate passes, a pull request left on main is an error annotation, exit 1', () =>
    Effect.gen(function* () {
      const passed = yield* lntt(['--guard'], { trigger: pullRequestEvent('opened', CANDIDATE) })
      assert.strictEqual(passed.code, 0)
      assert.match(passed.out.join('\n'), /^candidate guard: #40 passes: /)
      const left = yield* lntt(['--guard'], { trigger: pullRequestEvent('opened') })
      assert.strictEqual(left.code, 1)
      assert.match(left.out.join('\n'), /^::error title=Not on the candidate::#7 targets main/)
      assert.strictEqual(left.err, '', 'the annotation already says it')
      assert.deepStrictEqual([...passed.repository.asked, ...left.repository.asked], [])
      const named = yield* lntt(['--guard', '--pr', '7'])
      assert.strictEqual(named.code, 1)
      assert.deepStrictEqual(named.repository.asked, ['repository', 'pull request 7'])
    }),
  )

  it.effect('a usage error found once the configuration is read is one line, exit 2', () =>
    Effect.gen(function* () {
      for (const [args, world, message] of [
        [[], {}, 'without --pr or --follow, GITHUB_EVENT_PATH must name the event'],
        [['--pr', 'x7'], {}, '--pr takes a number, not x7'],
        [['--guard', '--pr', '0'], {}, '--pr takes a number, not 0'],
        [['--guard'], {}, '--guard without --pr reads the pull request from GITHUB_EVENT_PATH'],
        [['--guard'], { trigger: PUSH }, '--guard runs on a pull_request event'],
      ] as const) {
        const { code, err } = yield* lntt([...args], world)
        assert.strictEqual(code, 2, message)
        assert.strictEqual(err, `lntt ci: ${message}`)
      }
    }),
  )

  it.effect('--follow and --guard refuse the flags of a pull request, before anything is read', () =>
    Effect.gen(function* () {
      const flags = [['--event', 'x'], ['--head-ref', 'x'], ['--labels', 'x'], ['--merged']]
      for (const [mode, others] of [
        ['--follow', [['--pr', '7'], ...flags]],
        ['--guard', [['--follow'], ['--dry-run'], ...flags]],
      ] as const) {
        for (const flag of others) {
          const { code, err, dryRuns } = yield* lntt([mode, ...flag])
          assert.strictEqual(code, 2)
          assert.match(err, new RegExp(`^lntt ci: ${mode} takes no ${flag[0]}: `))
          assert.deepStrictEqual(dryRuns, [])
        }
      }
    }),
  )

  it.effect('a failure, of the event or of the repository, is one line, exit 1', () =>
    Effect.gen(function* () {
      const unread = yield* lntt([], { trigger: { unread: '/e.json holds no event object' } })
      assert.deepStrictEqual([unread.code, unread.err], [1, 'lntt ci: /e.json holds no event object'])
      const offline = yield* lntt(['--pr', '7'], { repository: { refuse: () => 'offline' } })
      assert.deepStrictEqual([offline.code, offline.err], [1, 'lntt ci: offline'])
    }),
  )
})
