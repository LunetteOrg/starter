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

  it.effect('each list asks for its state, its branch and the fields it gives', () => {
    const g = github((line) => {
      if (line.startsWith('api')) return '[{"ref":"refs/heads/candidate/4"},{"ref":"refs/heads/candidate/5"}]'
      return line.includes('--state all') ? '[{"headRefName":"candidate/3"}]' : '[{"number":7,"body":"b"}]'
    })
    return Effect.gen(function* () {
      const repository = yield* CandidateRepository
      const given = { ...REPO, base: 'candidate/4' }
      const seven = [{ number: 7, body: 'b' }]
      assert.deepStrictEqual(yield* repository.pullRequestsFrom({ ...REPO, head: 'candidate/4', base: 'main' }), seven)
      assert.deepStrictEqual(yield* repository.mergedInto(given), seven)
      assert.deepStrictEqual(yield* repository.bodiesMergedInto(given), seven)
      assert.deepStrictEqual(yield* repository.headsUnder({ ...REPO, prefix: 'candidate/' }), ['candidate/3'])
      const branches = yield* repository.branchesUnder({ ...REPO, prefix: 'candidate/' })
      assert.deepStrictEqual(branches, ['candidate/4', 'candidate/5'])
      assert.deepStrictEqual(
        g.reads.map((args) => args.join(' ')),
        [
          'pr list --repo o/r --state open --head candidate/4 --base main --json number,body',
          'pr list --repo o/r --state merged --base candidate/4 --limit 500 --json number,title,body,mergedAt',
          'pr list --repo o/r --state merged --base candidate/4 --limit 500 --json number,body',
          'pr list --repo o/r --state all --search head:candidate/ --limit 100 --json headRefName',
          'api repos/o/r/git/matching-refs/heads/candidate/',
        ],
      )
    }).pipe(Effect.provide(g.layer))
  })

  it.effect('how far a branch is behind, the tip of one, an issue, or a pull request under its number', () => {
    const g = github((line) => {
      if (line.includes('/compare/')) return '{"behindBy":2,"base":"b"}'
      if (line.includes('/commits/')) return '{"sha":"s","commit":{"tree":{"sha":"t"}}}'
      return JSON.stringify({ state: 'open', isPr: line.includes('/issues/8') })
    })
    return Effect.gen(function* () {
      const repository = yield* CandidateRepository
      const compared = yield* repository.behind({ ...REPO, base: 'main', head: 'candidate/4' })
      assert.deepStrictEqual(compared, { behindBy: 2, base: 'b' })
      assert.deepStrictEqual(yield* repository.tipOf({ ...REPO, branch: 'main' }), { sha: 's', tree: 't' })
      const issues = [yield* repository.issue({ ...REPO, number: 7 }), yield* repository.issue({ ...REPO, number: 8 })]
      assert.deepStrictEqual(issues, [
        { number: 7, state: 'open', isPr: false },
        { number: 8, state: 'open', isPr: true },
      ])
      const asIssue = '--jq {state: .state, isPr: (.pull_request != null)}'
      assert.deepStrictEqual(
        g.reads.map((args) => args.join(' ')),
        [
          'api repos/o/r/compare/main...candidate/4 --jq {behindBy: .behind_by, base: .base_commit.sha}',
          'api repos/o/r/commits/main',
          `api repos/o/r/issues/7 ${asIssue}`,
          `api repos/o/r/issues/8 ${asIssue}`,
        ],
      )
    }).pipe(Effect.provide(g.layer))
  })

  it.effect('a pull request: merged when it has a date, from a fork when it crosses, without what GitHub lacks', () => {
    const view = { number: 7, title: 't', baseRefName: 'main', headRefName: 'x', labels: [{ name: 'hotfix' }] }
    const said = {
      7: { ...view, body: null, mergedAt: null, author: null },
      8: { ...view, number: 8, body: 'b', mergedAt: 'now', author: { login: 'me' }, isCrossRepository: true },
      9: { ...view, number: 9, body: '', mergedAt: null, isCrossRepository: false },
    }
    const g = github((line) => JSON.stringify(said[Number(line.split(' ')[2]) as keyof typeof said]))
    return Effect.gen(function* () {
      const repository = yield* CandidateRepository
      const same = { title: 't', baseRef: 'main', headRef: 'x', labels: ['hotfix'] }
      assert.deepStrictEqual(yield* repository.pullRequest({ ...REPO, number: 7 }), {
        ...{ number: 7, ...same, body: '', merged: false },
      })
      assert.deepStrictEqual(yield* repository.pullRequest({ ...REPO, number: 8 }), {
        ...{ number: 8, ...same, body: 'b', merged: true, author: 'me', fromFork: true },
      })
      assert.strictEqual((yield* repository.pullRequest({ ...REPO, number: 9 })).fromFork, false)
      assert.strictEqual(
        g.reads[0]?.join(' '),
        'pr view 7 --repo o/r --json number,title,body,baseRefName,headRefName,labels,mergedAt,author,isCrossRepository',
      )
    }).pipe(Effect.provide(g.layer))
  })

  it.effect('the comments of an issue and of a pull request, from every page, one without a body empty', () => {
    const g = github((line) =>
      line.includes('/issues/9/') ? '["a"]\n["b","c"]' : '{"id":1,"body":"told"}\n{"id":2,"body":null}',
    )
    return Effect.gen(function* () {
      const repository = yield* CandidateRepository
      assert.deepStrictEqual(yield* repository.issueComments({ ...REPO, number: 9 }), ['a', 'b', 'c'])
      assert.deepStrictEqual(yield* repository.pullRequestComments({ ...REPO, number: 7 }), ['told', ''])
      assert.ok(g.reads.every((args) => args.includes('--paginate')))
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
