import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Gh, GhError } from '../../platform/gh.ts'
import { type CandidateFailed, CandidateRepository } from '../ports/candidate-repository.ts'
import { CandidateRepositoryGitHub } from './candidate-repository-github.ts'

const REPO = { repo: 'o/r' }

// gh as a runner that answers its arguments, every call recorded with its stdin.
function github(answer: (line: string) => string, options?: Parameters<typeof CandidateRepositoryGitHub>[0]) {
  const reads: string[][] = []
  const writes: { args: string[]; input?: string }[] = []
  const gh = Gh.over((args, { input, write } = {}) =>
    Effect.sync(() => {
      if (write) writes.push({ args, ...(input === undefined ? {} : { input }) })
      else reads.push(args)
      return answer(args.join(' '))
    }),
  )
  return { reads, writes, layer: CandidateRepositoryGitHub(options).pipe(Layer.provide(gh)) }
}

describe('CandidateRepositoryGitHub', () => {
  it.effect('the open candidates, with the fields the automation uses', () => {
    const g = github(() => '[{"number":40,"headRefName":"candidate/4"}]')
    return Effect.gen(function* () {
      const repository = yield* CandidateRepository
      const prs = yield* repository.candidates({ ...REPO, base: 'main', prefix: 'candidate/' })
      assert.deepStrictEqual(prs, [{ number: 40, headRefName: 'candidate/4' }])
      assert.deepStrictEqual(g.reads, [
        [
          ...['pr', 'list', '--repo', 'o/r', '--state', 'open', '--base', 'main'],
          ...['--search', 'head:candidate/', '--json', 'number,headRefName,headRefOid,body'],
        ],
      ])
    }).pipe(Effect.provide(g.layer))
  })

  it.effect('a draft pull request: its body on stdin, its number back, 0 when gh said nothing (a dry run)', () =>
    Effect.gen(function* () {
      const create = (said: string) => {
        const g = github(() => said)
        return Effect.map(
          Effect.flatMap(CandidateRepository, (repository) =>
            repository.createPullRequest({ ...REPO, base: 'main', head: 'candidate/5', title: 'Release 5', body: 'b' }),
          ).pipe(Effect.provide(g.layer)),
          (number) => ({ number, writes: g.writes }),
        )
      }
      const made = yield* create('https://github.com/o/r/pull/42')
      assert.strictEqual(made.number, 42)
      assert.deepStrictEqual(made.writes, [
        {
          args: [
            ...['pr', 'create', '--repo', 'o/r', '--draft', '--base', 'main', '--head', 'candidate/5'],
            ...['--title', 'Release 5', '--body-file', '-'],
          ],
          input: 'b',
        },
      ])
      assert.strictEqual((yield* create('')).number, 0)
      const odd = yield* Effect.flip(create('created'))
      assert.strictEqual(odd.message, 'gh pr create gave no pull request number: created')
    }),
  )

  it.effect('a new branch is one empty commit on the tip, then its ref; a dry run names the commit it lacks', () =>
    Effect.gen(function* () {
      for (const [said, sha] of [
        ['c0ffee', 'c0ffee'],
        ['', '<sha of the empty commit>'],
      ] as const) {
        const g = github(() => said)
        yield* Effect.flatMap(CandidateRepository, (repository) =>
          repository.createBranch({ ...REPO, name: 'candidate/5', from: { sha: 's', tree: 't' }, message: 'm' }),
        ).pipe(Effect.provide(g.layer))
        assert.deepStrictEqual(
          g.writes.map((w) => w.args.join(' ')),
          [
            'api repos/o/r/git/commits -f message=m -f tree=t -f parents[]=s --jq .sha',
            `api repos/o/r/git/refs -f ref=refs/heads/candidate/5 -f sha=${sha}`,
          ],
        )
      }
    }),
  )

  it.effect('every other write names its pull request or issue, a body on stdin', () => {
    const g = github(() => '')
    return Effect.gen(function* () {
      const repository = yield* CandidateRepository
      yield* repository.retarget({ ...REPO, number: 7, base: 'candidate/4' })
      yield* repository.editBody({ ...REPO, number: 40, body: 'new' })
      yield* repository.commentPullRequest({ ...REPO, number: '<new>', body: 'told' })
      yield* repository.commentIssue({ ...REPO, number: 9, body: 'closes' })
      yield* repository.closeIssue({ ...REPO, number: 9 })
      assert.deepStrictEqual(
        g.writes.map(({ args, input }) => [args.join(' '), input]),
        [
          ['pr edit 7 --repo o/r --base candidate/4', undefined],
          ['pr edit 40 --repo o/r --body-file -', 'new'],
          ['pr comment <new> --repo o/r --body-file -', 'told'],
          ['issue comment 9 --repo o/r --body-file -', 'closes'],
          ['issue close 9 --repo o/r --reason completed', undefined],
        ],
      )
      assert.deepStrictEqual(g.reads, [])
    }).pipe(Effect.provide(g.layer))
  })

  it.effect('an open pull request with its last change of base, by a person or by GitHub, from every page', () => {
    const pr = (number: number, nodes: object[], author: object | null = { login: 'me' }) => ({
      number,
      baseRefName: 'main',
      headRefName: 'x',
      author,
      labels: { nodes: [{ name: 'hotfix' }] },
      timelineItems: { nodes },
    })
    const pages = [
      [pr(1, [{ previousRefName: 'a', currentRefName: 'b' }])],
      [pr(2, [{ oldBase: 'c', newBase: 'd' }]), pr(3, [], null)],
    ]
    const g = github(() => pages.map((page) => JSON.stringify(page)).join('\n'))
    return Effect.gen(function* () {
      const open = yield* (yield* CandidateRepository).openPullRequests(REPO)
      const same = { baseRef: 'main', headRef: 'x', labels: ['hotfix'] }
      assert.deepStrictEqual(open, [
        { number: 1, ...same, author: 'me', lastBaseChange: { from: 'a', to: 'b' } },
        { number: 2, ...same, author: 'me', lastBaseChange: { from: 'c', to: 'd' } },
        { number: 3, ...same, lastBaseChange: null },
      ])
    }).pipe(Effect.provide(g.layer))
  })

  it.effect('the repository the session names is not asked of gh', () => {
    const named = github(() => 'other/one', { repository: 'session/one' })
    const asked = github(() => 'o/r')
    const repository = Effect.flatMap(CandidateRepository, (r) => r.repository)
    return Effect.gen(function* () {
      assert.strictEqual(yield* repository.pipe(Effect.provide(named.layer)), 'session/one')
      assert.deepStrictEqual(named.reads, [])
      assert.strictEqual(yield* repository.pipe(Effect.provide(asked.layer)), 'o/r')
    })
  })

  it.effect('an answer of another shape is a failure naming the call and the answer', () => {
    const g = github(() => '{}')
    return Effect.gen(function* () {
      const repository = yield* CandidateRepository
      const reads: Effect.Effect<unknown, CandidateFailed>[] = [
        repository.candidates({ ...REPO, base: 'main', prefix: 'candidate/' }),
        repository.branchesUnder({ ...REPO, prefix: 'candidate/' }),
        repository.headsUnder({ ...REPO, prefix: 'candidate/' }),
        repository.tipOf({ ...REPO, branch: 'main' }),
        repository.pullRequest({ ...REPO, number: 7 }),
        repository.mergedInto({ ...REPO, base: 'candidate/4' }),
      ]
      for (const read of reads) {
        const error = yield* Effect.flip(read)
        assert.strictEqual(error._tag, 'CandidateFailed')
        assert.match(error.message, /^gh .* an answer of another shape: \{\}$/)
      }
    }).pipe(Effect.provide(g.layer))
  })

  it.effect("a call gh refuses is a failure with gh's words", () => {
    const gh = Gh.over((args) => Effect.fail(new GhError({ args, output: 'HTTP 403' })))
    return Effect.gen(function* () {
      const error = yield* Effect.flip((yield* CandidateRepository).closeIssue({ ...REPO, number: 9 }))
      assert.strictEqual(error.message, 'gh issue close failed: HTTP 403')
    }).pipe(Effect.provide(CandidateRepositoryGitHub().pipe(Layer.provide(gh))))
  })
})
