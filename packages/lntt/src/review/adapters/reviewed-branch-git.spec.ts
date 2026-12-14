import { assert, describe, it } from '@effect/vitest'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { BranchBaseGit } from '../../branch/adapters/branch-base-git.ts'
import { ProjectConfigMemory } from '../../config/adapters/memory.ts'
import { Gh } from '../../platform/gh.ts'
import { Git } from '../../platform/git.ts'
import { ReviewedBranch } from '../ports/reviewed-branch.ts'
import { parseRefs, ReviewedBranchGit } from './reviewed-branch-git.ts'

const CANDIDATE = { delivery: { candidate: { prefix: 'candidate/' } } }

// A clone of feat/1/x where `commits` are the refs that name one; `git` answers the rest. No variable
// is set: in Actions GITHUB_REPOSITORY names the repository, and gh is not asked for it.
const over = (
  commits: string[],
  {
    git = {},
    data = {},
    invalid = null,
  }: { git?: Parameters<typeof Git.memory>[0]; data?: Record<string, unknown>; invalid?: string | null } = {},
) =>
  ReviewedBranchGit.pipe(
    Layer.provide(BranchBaseGit),
    Layer.provide(
      Layer.mergeAll(
        Git.memory({
          branch: Effect.succeed('feat/1/x'),
          current: Effect.succeed('feat/1/x'),
          originHead: Effect.succeed(null),
          verify: (rev) =>
            Effect.succeed(
              commits.includes(rev.replace(/\^\{commit\}$/, '').replace(/^refs\/remotes\//, '')) ? rev : null,
            ),
          ...git,
        }),
        // It cannot name the open candidate.
        Gh.memory({}),
        ProjectConfigMemory({ data, invalid }).layer,
      ),
    ),
    Layer.merge(ConfigProvider.layer(ConfigProvider.fromEnvRecord({}))),
  )

describe('the base of the branch under review', () => {
  const compared = (given?: string) => Effect.flatMap(ReviewedBranch, (branch) => branch.comparedWith(given))

  it.effect("with none given, the project's, with the line that says which", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* compared().pipe(Effect.provide(over(['origin/main']))), {
        ref: 'origin/main',
        said: 'base origin/main: the default branch (no delivery.candidate)',
      })
      assert.deepStrictEqual(yield* compared().pipe(Effect.provide(over(['origin/main'], { data: CANDIDATE }))), {
        ref: 'origin/main',
        said: 'the open candidate is unknown (gh repository failed: not answered): the base is origin/main; give --base if the branch is on a candidate',
      })
    }),
  )

  it.effect('the one given, as the remote has it, else as the clone does', () =>
    Effect.gen(function* () {
      const both = over(['origin/next', 'next'])
      assert.deepStrictEqual(yield* compared('next').pipe(Effect.provide(both)), { ref: 'origin/next', said: null })
      assert.deepStrictEqual(yield* compared('next').pipe(Effect.provide(over(['next']))), { ref: 'next', said: null })
    }),
  )

  it.effect('one that names nothing, or not fetched, is a failure that says what to run', () =>
    Effect.gen(function* () {
      assert.strictEqual(
        (yield* Effect.flip(compared('nowhere')).pipe(Effect.provide(over([])))).message,
        'no nowhere or origin/nowhere to compare the branch with: run git fetch origin, or check --base',
      )
      assert.strictEqual(
        (yield* Effect.flip(compared()).pipe(Effect.provide(over([])))).message,
        'no origin/main in this clone: run git fetch origin, or give --base',
      )
    }),
  )
})

describe('whether the branch under review is merged', () => {
  const merged = (head: string | null = null) =>
    Effect.flatMap(ReviewedBranch, (branch) => branch.merged('feat/1/x', head))
  const ancestor = (is: boolean) => ({ git: { isAncestor: () => Effect.succeed(is) } })
  const HERE = ['origin/main', 'refs/heads/feat/1/x']

  it.effect('its tip is in the base, or not', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* merged().pipe(Effect.provide(over(HERE, ancestor(true)))), {
        merged: true,
        why: 'in origin/main',
      })
      assert.deepStrictEqual(yield* merged().pipe(Effect.provide(over(HERE, ancestor(false)))), {
        merged: false,
        why: 'not in origin/main',
      })
      const gone = over(['origin/main'], ancestor(true))
      assert.strictEqual((yield* merged('abc1234').pipe(Effect.provide(gone))).merged, true, 'by its last head')
    }),
  )

  it.effect('never guessed: no base, an unknown candidate, or no commit of the branch', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* merged().pipe(Effect.provide(over([]))), {
        merged: null,
        why: 'no base to compare with (no origin/main in this clone: run git fetch origin, or give --base)',
      })
      const unknown = yield* merged().pipe(Effect.provide(over(HERE, { ...ancestor(true), data: CANDIDATE })))
      assert.strictEqual(unknown.merged, null)
      assert.match(unknown.why, /^the open candidate is unknown/)
      assert.deepStrictEqual(yield* merged().pipe(Effect.provide(over(['origin/main']))), {
        merged: null,
        why: 'no commit of feat/1/x to compare with origin/main',
      })
    }),
  )

  it.effect('a configuration that cannot be read is a failure, not a base that is missing', () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(merged()).pipe(Effect.provide(over(HERE, { invalid: 'board: unknown key' })))
      assert.match(failed.message, /board: unknown key/)
    }),
  )
})

describe('the branch under review in git', () => {
  it.effect('a commit is held by what descends from it, not by what it descends from', () => {
    const history = ['c1', 'c2', 'c3']
    const git = {
      isAncestor: (commit: string, of: string) =>
        Effect.succeed(history.includes(commit) && history.indexOf(commit) <= history.indexOf(of)),
    }
    return Effect.gen(function* () {
      const branch = yield* ReviewedBranch
      assert.strictEqual(yield* branch.holds('c1', 'c3'), true)
      assert.strictEqual(yield* branch.holds('c3', 'c1'), false)
      assert.strictEqual(yield* branch.holds('c99', 'c3'), false, 'rewritten by a rebase')
    }).pipe(Effect.provide(over([], { git })))
  })

  it.effect('HEAD detached has no name; a branch with no commit has one only as checked out', () =>
    Effect.gen(function* () {
      const detached = { git: { branch: Effect.succeed('HEAD'), current: Effect.succeed('') } }
      yield* Effect.gen(function* () {
        const branch = yield* ReviewedBranch
        assert.deepStrictEqual([yield* branch.name, yield* branch.checkedOut], [null, null])
      }).pipe(Effect.provide(over([], detached)))
    }),
  )

  it.effect('a range is read with the attributes of the base; a fork is where the branch left a ref', () => {
    const asked: string[][] = []
    const note = (name: string) => (range: string, attrs?: string) =>
      Effect.sync(() => {
        asked.push([name, range, String(attrs)])
        return name
      })
    const git = {
      changed: (range: string, attrs?: string) => Effect.map(note('changed')(range, attrs), (name) => [name]),
      diff: note('diff'),
      written: note('written'),
      mergeBase: (a: string, b: string) => Effect.succeed(`${a}+${b}`),
      short: (rev: string) => Effect.succeed(`short ${rev}`),
    }
    return Effect.gen(function* () {
      const branch = yield* ReviewedBranch
      const range = { from: 'a', to: 'b' }
      assert.deepStrictEqual(
        [yield* branch.files(range, 'm'), yield* branch.diff(range, 'm'), yield* branch.written(range, 'm')],
        [['changed'], 'diff', 'written'],
      )
      assert.deepStrictEqual(asked, [
        ['changed', 'a..b', 'm'],
        ['diff', 'a..b', 'm'],
        ['written', 'a..b', 'm'],
      ])
      assert.strictEqual(yield* branch.forkedFrom('main'), 'short HEAD+main')
    }).pipe(Effect.provide(over([], { git })))
  })

  it('the branches of the clone: local with a gone upstream, of any remote, and checked out', () => {
    const refs = parseRefs(
      [
        'refs/heads/main\t',
        'refs/heads/feat/1/merged\t[gone]',
        'refs/heads/feat/2/open\t[ahead 1]',
        'refs/remotes/origin/HEAD\t',
        'refs/remotes/origin/feat/3/remote\t',
      ].join('\n'),
      'worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /w\nHEAD def\nbranch refs/heads/feat/4/here\n',
    )
    assert.deepStrictEqual(
      [...refs.local],
      [
        ['main', false],
        ['feat/1/merged', true],
        ['feat/2/open', false],
      ],
    )
    assert.deepStrictEqual([...refs.remote], ['feat/3/remote'])
    assert.deepStrictEqual([...refs.checkedOut], ['main', 'feat/4/here'])
  })
})
