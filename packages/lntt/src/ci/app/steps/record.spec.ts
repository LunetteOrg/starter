import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { type AutomationStart, automation, candidateConfig } from '../../../testing/candidate.ts'
import { type MemoryIssue, type MemoryPullRequest, memoryPullRequest } from '../../adapters/candidate-memory.ts'
import { candidateBody } from '../../domain/candidate-body.ts'
import { announceComment } from '../../domain/candidate-comments.ts'
import { record } from './record.ts'

const TOLD = announceComment(candidateConfig, { candidateBranch: 'candidate/4', candidatePr: 40 })
const CANDIDATE = { number: 40, headRef: 'candidate/4', body: candidateBody(candidateConfig, 4) }
const MERGED = {
  number: 70,
  title: 'ci: cache',
  body: 'Closes #69',
  baseRef: 'candidate/4',
  merged: true,
  mergedAt: '2026-10-13T10:05:00Z',
}
const EARLIER = {
  number: 60,
  title: 'feat: x',
  body: 'Fixes #59',
  baseRef: 'candidate/4',
  merged: true,
  mergedAt: '2026-10-13T10:00:00Z',
}

// An issue's only board, at Todo.
const onBoard = (options = ['Todo', 'In release', 'Done']) => [
  {
    item: 'I',
    project: 'P',
    title: 'board',
    field: 'F',
    options: options.map((name) => ({ id: `opt-${name}`, name })),
    current: 'opt-Todo',
  },
]

// #70 squashed into candidate/4, over the pull requests and issues given.
const squashed = (
  start: {
    pullRequests?: Array<Partial<MemoryPullRequest> & { number: number }>
    issues?: MemoryIssue[]
    refuse?: (call: string) => string | undefined
  } & Omit<AutomationStart, 'repository'> = {},
  pr: object = {},
) => {
  const { pullRequests = [CANDIDATE, MERGED], issues = [{ number: 69 }], refuse, ...rest } = start
  const a = automation({ repository: { pullRequests, issues, ...(refuse ? { refuse } : {}) }, ...rest })
  return Effect.map(Effect.result(a.on(record(a.run, { ...memoryPullRequest(MERGED), ...pr }))), (result) => ({
    ...a,
    failure: result._tag === 'Failure' ? result.failure.message : null,
  }))
}

describe('record', () => {
  it.effect("writes the pull request into the candidate's body, and tells the issue it closes", () =>
    Effect.gen(function* () {
      const a = yield* squashed()
      assert.deepStrictEqual(a.writes(), ['edit 40', 'comment on issue 69'])
      assert.match(a.pullRequest(40).body, /- #70 ci: cache[\s\S]*Closes #69/)
      assert.deepStrictEqual(a.issue(69).comments, [TOLD])
    }),
  )

  it.effect('a second run writes nothing', () =>
    Effect.gen(function* () {
      const first = yield* squashed()
      const a = yield* squashed({ pullRequests: first.repository.pullRequests, issues: first.repository.issues })
      assert.deepStrictEqual(a.writes(), [])
      assert.include(a.lines, 'candidate: #70 is already in #40.')
    }),
  )

  it.effect('rebuilds the lists from every merged pull request, in merge order, a missed run included', () =>
    Effect.gen(function* () {
      const a = yield* squashed({
        pullRequests: [CANDIDATE, MERGED, EARLIER],
        issues: [{ number: 69 }, { number: 59 }],
      })
      assert.match(a.pullRequest(40).body, /- #60 feat: x\n- #70 ci: cache\n/)
      assert.match(a.pullRequest(40).body, /Closes #59\nCloses #69\n/)
      assert.strictEqual(a.issue(59).comments.length, 1)
      assert.strictEqual(a.issue(69).comments.length, 1)
    }),
  )

  it.effect('a pull request the list does not have yet is recorded too', () =>
    Effect.gen(function* () {
      const a = yield* squashed({ pullRequests: [CANDIDATE] })
      assert.match(a.pullRequest(40).body, /- #70 ci: cache/)
    }),
  )

  it.effect('a closed pull request not merged, or not into a candidate, records nothing', () =>
    Effect.gen(function* () {
      for (const pr of [{ merged: false }, { baseRef: 'main' }]) {
        const a = yield* squashed({}, pr)
        assert.deepStrictEqual(a.repository.asked, [])
      }
    }),
  )

  it.effect("fails, naming the issues, when the candidate's pull request is missing", () =>
    Effect.gen(function* () {
      const a = yield* squashed({ pullRequests: [MERGED] })
      assert.strictEqual(
        a.failure,
        'no open pull request from candidate/4 into main: the issues of #70 (#69) are not recorded.',
      )
    }),
  )

  it.effect('the open issues it closes move to the release status, one already told included', () =>
    Effect.gen(function* () {
      for (const comments of [[], [TOLD]]) {
        const a = yield* squashed({ issues: [{ number: 69, comments }], boards: { entries: { 69: onBoard() } } })
        assert.deepStrictEqual(a.boards.moves, ['I to opt-In release'])
      }
      const closed = yield* squashed({
        issues: [{ number: 69, closed: true }],
        boards: { entries: { 69: onBoard() } },
      })
      assert.deepStrictEqual(closed.boards.moves, [])
    }),
  )

  it.effect("the status is the configuration's", () =>
    Effect.gen(function* () {
      const a = yield* squashed({
        boards: { entries: { 69: onBoard(['Todo', 'Shipping']) } },
        config: { ...candidateConfig, status: { inRelease: 'Shipping', done: 'Done' } },
      })
      assert.deepStrictEqual(a.boards.moves, ['I to opt-Shipping'])
    }),
  )

  it.effect('a comment that fails does not leave the board behind, and fails the run after it', () =>
    Effect.gen(function* () {
      const a = yield* squashed({
        boards: { entries: { 69: onBoard() } },
        refuse: (call) => (call === 'comment on issue 69' ? 'comment refused' : undefined),
      })
      assert.deepStrictEqual(a.boards.moves, ['I to opt-In release'])
      assert.strictEqual(a.failure, 'issues without the announcement of candidate/4: #69: comment refused')
    }),
  )

  it.effect('an issue that cannot be read is neither told nor moved, and fails the run', () =>
    Effect.gen(function* () {
      const a = yield* squashed({ issues: [], boards: { entries: { 69: onBoard() } } })
      assert.deepStrictEqual(a.boards.moves, [])
      assert.match(a.failure ?? '', /issues without the announcement of candidate\/4: #69: /)
    }),
  )
})
