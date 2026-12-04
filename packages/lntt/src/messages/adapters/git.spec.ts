import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { Git, GitError } from '../../platform/git.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { CheckedOut } from '../ports/checked-out.ts'
import { CheckedOutGit } from './git.ts'

const LISTING = [
  'worktree /repo\nHEAD 1\nbranch refs/heads/main',
  'worktree /w/other\nHEAD 2\nbranch refs/heads/olivia/feat-7-x',
  'worktree /w/gone\nHEAD 3\nbranch refs/heads/feat/9/gone',
  'worktree /w/detached\nHEAD 4\ndetached',
].join('\n\n')

// CheckedOutGit over git in memory (`worktrees` its listing, or a failure with none) and a file
// system in memory where /repo, /w/other and /w/detached exist.
const checkedOut = (worktrees: string | null, top = '/w/other\n') =>
  CheckedOutGit.pipe(
    Layer.provide(
      Layer.mergeAll(
        memoryFileSystem({ dirs: ['/repo', '/w/other', '/w/detached'] }).layer,
        Git.memory({
          root: Effect.succeed(top),
          worktrees: (gitDir) =>
            worktrees === null
              ? Effect.fail(new GitError({ args: ['--git-dir', gitDir], output: 'not a git repository' }))
              : Effect.succeed(worktrees),
        }),
      ),
    ),
  )

describe('CheckedOutGit', () => {
  it.effect('the worktrees git lists that exist, with their branch; a detached one with none', () =>
    Effect.gen(function* () {
      const found = yield* Effect.flatMap(CheckedOut, (c) => c.worktrees('/repo/.git')).pipe(
        Effect.provide(checkedOut(LISTING)),
      )
      assert.deepStrictEqual(found, [
        { path: '/repo', branch: 'main' },
        { path: '/w/other', branch: 'olivia/feat-7-x' },
        { path: '/w/detached', branch: null },
      ])
    }),
  )

  it.effect('a mailbox outside a git directory cannot tell who is alive', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Effect.flatMap(CheckedOut, (c) => c.worktrees('/tmp'))).pipe(
        Effect.provide(checkedOut(null)),
      )
      assert.match(error.message, /cannot list the worktrees of \/tmp: the mailbox must be in a git common directory/)
    }),
  )

  it.effect('the worktree this runs in is the top git gives', () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* Effect.flatMap(CheckedOut, (c) => c.here).pipe(Effect.provide(checkedOut(''))),
        '/w/other',
      )
    }),
  )
})
