import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { automation } from '../../../testing/candidate.ts'
import type { CandidateRepositoryStart, HistoryStart } from '../../adapters/candidate-memory.ts'
import { follow } from './follow.ts'

const BRING = 'bring main candidate/4'
const FOLLOWED = '<!-- candidate:followed:'

// candidate/4 at `old`, the base one commit ahead at `main-sha`, both brought here; `into`, the
// pull requests open into the candidate.
const following = (
  history: HistoryStart = {},
  { into = [], ...repository }: { into?: number[] } & CandidateRepositoryStart = {},
) => {
  const a = automation({
    repository: {
      pullRequests: [
        { number: 40, headRef: 'candidate/4' },
        { number: 20 },
        ...into.map((number) => ({ number, baseRef: 'candidate/4' })),
      ],
      branches: { 'candidate/4': 'old' },
      behind: { 'candidate/4': 1 },
      ...repository,
    },
    history: { commits: ['main-sha'], published: { 'candidate/4': 'old' }, ...history },
  })
  return Effect.map(Effect.result(a.on(follow(a.run))), (result) => ({
    ...a,
    outcome: result._tag === 'Success' ? result.success.outcome : null,
    failure: result._tag === 'Failure' ? result.failure.message : null,
  }))
}

describe('follow', () => {
  it.effect('nobody on the candidate: its commits are replayed on the base and replace it', () =>
    Effect.gen(function* () {
      const a = yield* following()
      assert.strictEqual(a.outcome, 'updated')
      assert.deepStrictEqual(a.history.asked, [
        BRING,
        'replay old on main-sha',
        'publish old-on-main-sha as candidate/4 replacing old',
      ])
      assert.deepStrictEqual(a.writes(), ['comment on pull request 40'])
      assert.match(a.pullRequest(40).comments[0] ?? '', /rebased[\s\S]*no pull request is open into it/)
      assert.include(a.lines, 'candidate: candidate/4 rebased on main main-sha: old → old-on-m.')
    }),
  )

  it.effect('pull requests on the candidate: the base is joined to it, replacing nothing, and each is told', () =>
    Effect.gen(function* () {
      const a = yield* following({}, { into: [15, 12] })
      assert.strictEqual(a.outcome, 'updated')
      assert.deepStrictEqual(a.history.asked, [
        BRING,
        'join old and main-sha: Merge main into candidate/4 / main at main-sha.',
        'publish old-and-main-sha as candidate/4',
      ])
      assert.deepStrictEqual(a.writes(), [
        'comment on pull request 40',
        'comment on pull request 12',
        'comment on pull request 15',
      ])
      for (const number of [40, 12, 15])
        assert.include(a.pullRequest(number).comments[0] ?? '', `${FOLLOWED}old-and-main-sha -->`)
    }),
  )

  it.effect('a conflict publishes nothing, warns, and names the files on the candidate', () =>
    Effect.gen(function* () {
      for (const into of [[], [12]]) {
        const a = yield* following({ combined: { files: ['a.txt', 'b.txt'] } }, { into })
        assert.strictEqual(a.outcome, 'conflict')
        assert.notOk(a.history.asked.some((call) => call.startsWith('publish')))
        assert.deepStrictEqual(a.writes(), ['comment on pull request 40'])
        assert.match(a.pullRequest(40).comments[0] ?? '', /<!-- candidate:follow:main-sha:old -->[\s\S]*`a\.txt`/)
        assert.ok(
          a.lines.some((l) =>
            /^::warning title=Candidate not updated::.* a conflict in a\.txt, b\.txt; nothing/.test(l),
          ),
        )
      }
    }),
  )

  it.effect('a refused publication warns and tells the candidate why', () =>
    Effect.gen(function* () {
      const a = yield* following({ refused: '! [rejected] (stale info)' })
      assert.strictEqual(a.outcome, 'refused')
      assert.match(a.pullRequest(40).comments[0] ?? '', /stale info[\s\S]*An admin brings it up to date/)
      assert.ok(a.lines.some((l) => /^::warning .* was refused \(! \[rejected\] \(stale info\)\)/.test(l)))
    }),
  )

  it.effect('a comment already written is not written again', () =>
    Effect.gen(function* () {
      const comments = ['<!-- candidate:follow:main-sha:old -->\nearlier']
      const pullRequests = [{ number: 40, headRef: 'candidate/4', comments }]
      const a = yield* following({ combined: { files: ['a.txt'] } }, { pullRequests })
      assert.strictEqual(a.outcome, 'conflict')
      assert.deepStrictEqual(a.writes(), [])
    }),
  )

  it.effect('a comment that fails once the candidate is updated is a warning, and the others are told', () =>
    Effect.gen(function* () {
      const a = yield* following(
        {},
        {
          into: [12, 15],
          refuse: (call) => (call === 'comment on pull request 12' ? 'HTTP 502\nbad gateway' : undefined),
        },
      )
      assert.strictEqual(a.outcome, 'updated')
      assert.strictEqual(a.pullRequest(15).comments.length, 1)
      assert.include(
        a.lines,
        '::warning title=Candidate updated, comment not written::candidate/4 is at old-and-; the comment on #12 failed (HTTP 502 bad gateway)',
      )
    }),
  )

  it.effect('the candidate moved after it was read, or a base not brought: left as it is', () =>
    Effect.gen(function* () {
      for (const history of [{ published: { 'candidate/4': 'newer' } }, { commits: [] }]) {
        const a = yield* following(history)
        assert.strictEqual(a.outcome, 'moved-meanwhile')
        assert.deepStrictEqual(a.history.asked, [BRING])
        assert.deepStrictEqual(a.writes(), [])
      }
    }),
  )

  it.effect('a candidate read without its commit is followed from where it is published', () =>
    Effect.gen(function* () {
      const a = yield* following({ published: { 'candidate/4': 'fetched' } }, { branches: {} })
      assert.strictEqual(a.outcome, 'updated')
      assert.include(a.history.asked, 'replay fetched on main-sha')
    }),
  )

  it.effect('a candidate that moved is said with both commits, though the base was brought', () =>
    Effect.gen(function* () {
      const a = yield* following({ published: { 'candidate/4': 'newer' } })
      assert.include(
        a.lines,
        'candidate: candidate/4 moved between the read (old) and the fetch (newer): left as it is, the next run follows main.',
      )
    }),
  )

  it.effect('the base already in the candidate, or no candidate open: the history is not asked', () =>
    Effect.gen(function* () {
      const ancestor = yield* following({}, { behind: {} })
      assert.strictEqual(ancestor.outcome, 'none')
      assert.notInclude(ancestor.repository.asked, 'open pull requests')
      const none = yield* following({}, { pullRequests: [] })
      assert.deepStrictEqual(none.lines, ['candidate: follow main: no candidate open'])
      assert.deepStrictEqual([...ancestor.history.asked, ...none.history.asked], [])
    }),
  )

  it.effect('a run without the clone says so and asks nothing', () =>
    Effect.gen(function* () {
      const a = automation()
      const result = yield* a.on(follow({ ...a.run, clone: false }))
      assert.strictEqual(result.outcome, 'no-git')
      assert.match(a.lines.join('\n'), /no git client in this run/)
      assert.deepStrictEqual(a.repository.asked, [])
    }),
  )

  it.effect('a history that cannot be brought fails the step', () =>
    Effect.gen(function* () {
      const a = yield* following({ unreachable: 'git fetch failed: no remote' })
      assert.strictEqual(a.failure, 'git fetch failed: no remote')
      assert.deepStrictEqual(a.writes(), [])
    }),
  )
})
