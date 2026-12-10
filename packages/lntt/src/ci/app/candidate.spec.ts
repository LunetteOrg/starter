// What each event asks of the steps (./candidate.ts): their order, and what one failing leaves of
// the others. Each step has its own spec in ./steps/; the command line is ../cli/candidate.spec.ts's.

import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { automation, candidateConfig } from '../../testing/candidate.ts'
import { memoryPullRequest } from '../adapters/candidate-memory.ts'
import { retrospectiveComment } from '../domain/candidate-comments.ts'
import { candidateMerged, handle, handlePush } from './candidate.ts'

const CANDIDATE = { number: 50, headRef: 'candidate/5', comments: [retrospectiveComment(candidateConfig)] }
const PR = { number: 70, headRef: 'ci/69/x' }
const STRANDED = { number: 12, baseRef: 'candidate/3' }
const MERGED = { number: 40, headRef: 'candidate/4', merged: true, body: 'Closes #69' }

const noCompare = (call: string) => (call === 'behind candidate/5' ? 'compare refused' : undefined)

describe('handle', () => {
  it.effect('sweeps and follows on every event, then does what the event asks', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [CANDIDATE, STRANDED, PR] } })
      yield* a.on(handle(a.run, 'opened', memoryPullRequest(PR)))
      assert.deepStrictEqual(
        a.writes().filter((call) => call.startsWith('retarget')),
        ['retarget 12', 'retarget 70'],
      )
      const followed = a.lines.indexOf('candidate: follow main: main is an ancestor of candidate/5')
      assert.ok(followed >= 0, a.lines.join('\n'))
      assert.ok(followed < a.lines.findIndex((line) => line.startsWith('candidate: #70')))
    }),
  )

  it.effect('a failure following the base is a warning: the event is still handled', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [CANDIDATE, PR], refuse: noCompare } })
      yield* a.on(handle(a.run, 'ready_for_review', memoryPullRequest(PR)))
      assert.strictEqual(a.pullRequest(70).baseRef, 'candidate/5')
      assert.include(
        a.lines,
        '::warning title=Candidate not updated::following main failed (compare refused); the next run tries again',
      )
    }),
  )

  it.effect(
    'a pull request closed is recorded, the candidate merged closes its issues, another action is nothing',
    () =>
      Effect.gen(function* () {
        const lines = Effect.fnUntraced(function* (action: string, pr: Parameters<typeof memoryPullRequest>[0]) {
          const a = automation({ repository: { issues: [{ number: 69 }] } })
          yield* a.on(handle(a.run, action, memoryPullRequest(pr)))
          return a.lines.join('\n')
        })
        assert.match(yield* lines('closed', PR), /#70 is not a merge into a candidate/)
        assert.match(yield* lines('closed', MERGED), /candidate\/4 merged: closing #69/)
        assert.match(yield* lines('labeled', PR), /event labeled, nothing to do/)
      }),
  )
})

describe('handlePush', () => {
  it.effect('a failure following the base fails the run, which turns red', () =>
    Effect.gen(function* () {
      const a = automation({ repository: { pullRequests: [CANDIDATE, STRANDED], refuse: noCompare } })
      const error = yield* Effect.flip(a.on(handlePush(a.run)))
      assert.strictEqual(error.message, 'compare refused')
      assert.strictEqual(a.pullRequest(12).baseRef, 'candidate/5', 'the sweep came first')
    }),
  )
})

describe('candidateMerged', () => {
  const rules = {
    project: { owner: 'o', ownerType: 'organization', number: 1 },
    status: { name: 'Status', initial: 'Todo', ready: 'Ready' },
    subIssues: false,
    blockedBy: true,
  }

  it.effect('closes the issues, moves what it left behind, then checks who waited', () =>
    Effect.gen(function* () {
      const a = automation({
        repository: {
          pullRequests: [MERGED, CANDIDATE, { number: 12, baseRef: 'candidate/4' }],
          issues: [{ number: 69 }],
        },
        ready: { waiting: { 69: { closed: true, blocked: [], more: false } } },
        config: { ...candidateConfig, ready: rules },
      })
      yield* a.on(candidateMerged(a.run, memoryPullRequest(MERGED)))
      assert.deepStrictEqual(a.writes(), ['close issue 69', 'retarget 12', 'comment on pull request 12'])
      assert.strictEqual(a.lines.at(-1), 'candidate: Ready check: moved none; left none.')
    }),
  )

  it.effect('one failing does not stop the others, and the run fails after them, naming each', () =>
    Effect.gen(function* () {
      const a = automation({
        repository: { pullRequests: [MERGED, CANDIDATE, { number: 12, baseRef: 'candidate/4' }] },
        ready: {},
        config: { ...candidateConfig, ready: rules },
      })
      const error = yield* Effect.flip(a.on(candidateMerged(a.run, memoryPullRequest(MERGED))))
      assert.strictEqual(a.pullRequest(12).baseRef, 'candidate/5')
      assert.match(
        error.message,
        /^issues not closed by the merge of candidate\/4: #69: .*; issues the Ready check could/,
      )
    }),
  )
})
