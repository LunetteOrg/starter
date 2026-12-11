import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { type AutomationStart, automation, candidateConfig } from '../../../testing/candidate.ts'
import { memoryPullRequest } from '../../adapters/candidate-memory.ts'
import { retrospectiveComment } from '../../domain/candidate-comments.ts'
import { retarget } from './retarget.ts'

const RETRO = retrospectiveComment(candidateConfig)
const PR = { number: 70, headRef: 'ci/69/x' }
const CANDIDATE = { number: 40, headRef: 'candidate/4', comments: [RETRO] }

// #70 opened into main, and what the repository and the run are after.
const opened = (start: AutomationStart = {}, pr: object = {}) => {
  const a = automation(start)
  return Effect.map(Effect.result(a.on(retarget(a.run, { ...memoryPullRequest(PR), ...pr }))), (result) => ({
    ...a,
    result,
  }))
}

describe('retarget', () => {
  it.effect('moves the pull request onto the open candidate and tells it', () =>
    Effect.gen(function* () {
      const a = yield* opened({ repository: { pullRequests: [CANDIDATE, PR] } })
      assert.deepStrictEqual(a.writes(), ['retarget 70', 'comment on pull request 70'])
      assert.strictEqual(a.pullRequest(70).baseRef, 'candidate/4')
      assert.match(a.pullRequest(70).comments[0] ?? '', /candidate\/4.*#40/)
      assert.match(a.pullRequest(70).comments[0] ?? '', /`hotfix` label/)
      assert.deepStrictEqual(a.lines, [
        'candidate: #70 (ci/69/x → main): moving it, it targets main.',
        'candidate: open candidate candidate/4 (#40).',
      ])
    }),
  )

  it.effect('onto the lowest of the open candidates', () =>
    Effect.gen(function* () {
      const other = { number: 41, headRef: 'candidate/10' }
      const a = yield* opened({ repository: { pullRequests: [other, CANDIDATE, PR] } })
      assert.strictEqual(a.pullRequest(70).baseRef, 'candidate/4')
    }),
  )

  it.effect('with none open, the next candidate is created from the base with its retrospective comment', () =>
    Effect.gen(function* () {
      const a = yield* opened({
        repository: {
          pullRequests: [
            { number: 9, headRef: 'feat/candidate/9' },
            { number: 50, headRef: 'candidate/5', closed: true },
            { number: 51, headRef: 'candidate/x', closed: true },
            PR,
          ],
          branches: { 'candidate/2': 'two' },
        },
      })
      assert.strictEqual(a.repository.branches['candidate/6'], 'empty commit on main-sha')
      const created = a.pullRequest(71)
      assert.deepStrictEqual([created.headRef, created.baseRef, created.title], ['candidate/6', 'main', 'candidate 6'])
      assert.deepStrictEqual(created.comments, [RETRO])
      assert.ok(RETRO.endsWith(`\n\n${candidateConfig.retrospective}`))
      assert.match(RETRO, /`pnpm exec lntt retro add --label <label> "<one sentence>"`/)
      assert.match(RETRO, /\(`pnpm exec lntt check body --pr <n>`\)/)
      assert.strictEqual(a.pullRequest(70).baseRef, 'candidate/6')
      assert.match(a.pullRequest(70).comments[0] ?? '', /#71/)
      assert.include(a.lines, 'candidate: no candidate open, creating candidate/6 from main @ main-sha.')
    }),
  )

  it.effect('in a dry run the candidate it would create has no number yet: every line and comment says <new>', () =>
    Effect.gen(function* () {
      const a = yield* opened({ repository: { pullRequests: [PR], dryRun: true } })
      assert.deepStrictEqual(a.writes(), [
        'create branch candidate/1',
        'create pull request from candidate/1',
        'comment on pull request <new>',
        'retarget 70',
        'comment on pull request 70',
      ])
      assert.strictEqual(a.repository.written['comment on pull request <new>'], RETRO)
      assert.match(a.repository.written['comment on pull request 70'] ?? '', /candidate\/1.*#<new>/)
      assert.include(a.lines, 'candidate: open candidate candidate/1 (#<new>).')
      assert.strictEqual(a.pullRequest(70).baseRef, 'main')
    }),
  )

  it.effect('a prefix of release/ names the candidate a release', () =>
    Effect.gen(function* () {
      const a = yield* opened({
        repository: { pullRequests: [{ number: 50, headRef: 'release/7', closed: true }, PR] },
        config: { ...candidateConfig, prefix: 'release/' },
      })
      assert.strictEqual(a.pullRequest(71).title, 'release 8')
      assert.match(a.pullRequest(71).comments[0] ?? '', /The retrospective of this release/)
      assert.strictEqual(a.pullRequest(70).baseRef, 'release/8')
    }),
  )

  it.effect('a branch left without its pull request is reused, the pull request alone created', () =>
    Effect.gen(function* () {
      const a = yield* opened({
        repository: {
          pullRequests: [{ number: 50, headRef: 'candidate/5', closed: true }, PR],
          branches: { 'candidate/6': 'left' },
        },
      })
      assert.strictEqual(a.writes()[0], 'create pull request from candidate/6')
      assert.strictEqual(a.repository.branches['candidate/6'], 'left')
      assert.strictEqual(a.pullRequest(70).baseRef, 'candidate/6')
    }),
  )

  it.effect('an open candidate without its retrospective comment gets it, then the move', () =>
    Effect.gen(function* () {
      const bare = { ...CANDIDATE, comments: ['Moved onto candidate/4.'] }
      const a = yield* opened({ repository: { pullRequests: [bare, PR] } })
      assert.deepStrictEqual(a.writes(), ['comment on pull request 40', 'retarget 70', 'comment on pull request 70'])
      assert.strictEqual(a.pullRequest(40).comments[1], RETRO)
    }),
  )

  it.effect('a retrospective comment that fails is a warning on one line: the pull request still moves', () =>
    Effect.gen(function* () {
      const a = yield* opened({
        repository: {
          pullRequests: [CANDIDATE, PR],
          refuse: (call) => (call === 'comments of pull request 40' ? 'quota 100% used\r\nretry later' : undefined),
        },
      })
      assert.strictEqual(a.pullRequest(70).baseRef, 'candidate/4')
      assert.include(
        a.lines,
        '::warning title=Retrospective comment::candidate/4: not written (quota 100%25 used retry later); pnpm exec lntt retro add writes it',
      )
    }),
  )

  it.effect('a hotfix is neither moved nor read about', () =>
    Effect.gen(function* () {
      const a = yield* opened({ repository: { pullRequests: [PR] } }, { labels: ['hotfix'] })
      assert.deepStrictEqual(a.repository.asked, [])
      assert.deepStrictEqual(a.lines, ['candidate: #70 (ci/69/x → main): it stays, a hotfix stays on main.'])
    }),
  )

  it.effect('a candidate that cannot be created fails the step, and nothing moves', () =>
    Effect.gen(function* () {
      const a = yield* opened({
        repository: { pullRequests: [PR], refuse: (call) => (call.startsWith('create pull') ? 'refused' : undefined) },
      })
      assert.ok(a.result._tag === 'Failure' && a.result.failure.message === 'refused')
      assert.strictEqual(a.pullRequest(70).baseRef, 'main')
    }),
  )
})
