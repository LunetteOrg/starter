import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { BranchBaseGit } from '../../branch/adapters/branch-base-git.ts'
import { Gh, GhError, type GhOperations } from '../../platform/gh.ts'
import { Git, GitError, type GitOperations } from '../../platform/git.ts'
import { candidateConfigOf } from '../domain/candidate-config.ts'
import type { EventName, EventOptions } from '../domain/event.ts'
import { LocalCommit } from '../ports/local-commit.ts'
import { LocalCommitGit } from './commit-git.ts'

// A clone on feat/x, with origin/main fetched and src/a.ts changed against it.
const clone = (answers: Partial<GitOperations> = {}, gh: Partial<GhOperations> = {}) =>
  LocalCommitGit.pipe(Layer.provide(BranchBaseGit), Layer.provide(Layer.merge(repository(answers), Gh.memory(gh))))

const localEvent = (name: EventName, base: string, options?: EventOptions) =>
  Effect.flatMap(LocalCommit, (commit) => commit.event(name, base, options))
const changedAgainst = (branch: string) => Effect.flatMap(LocalCommit, (commit) => commit.changedAgainst(branch))

const repository = (answers: Partial<GitOperations>) =>
  Git.memory({
    branch: Effect.succeed('feat/x'),
    verify: (rev) =>
      Effect.succeed(rev === 'HEAD' ? 'c0ffee' : ['origin/main', 'refs/heads/topic'].includes(rev) ? rev : null),
    changed: (range) => Effect.succeed(range === 'origin/main...HEAD' ? ['src/a.ts'] : []),
    originUrl: Effect.succeed('git@github.com:acme/app.git'),
    originHead: Effect.succeed('origin/main'),
    ...answers,
  })

describe('localEvent', () => {
  it.effect('a pull request of the branch into the base, diffed from its remote ref', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* localEvent('pull_request', 'main'), {
        name: 'pull_request',
        base: 'main',
        head: 'feat/x',
        sha: 'c0ffee',
        baseRef: 'origin/main',
        changed: ['src/a.ts'],
        repository: 'acme/app',
        defaultBranch: 'main',
      })
    }).pipe(Effect.provide(clone())),
  )

  it.effect('the resolved base ref wins; a base with no local ref leaves the changed files unknown', () =>
    Effect.gen(function* () {
      const given = yield* localEvent('pull_request', 'candidate/3', { baseRef: 'origin/main' })
      assert.deepStrictEqual([given.baseRef, given.changed], ['origin/main', ['src/a.ts']])
      const none = yield* localEvent('pull_request', 'nowhere')
      assert.deepStrictEqual([none.baseRef, none.changed], [null, null])
    }).pipe(Effect.provide(clone())),
  )

  it.effect('a push of a commit already on the base brings its last commit', () =>
    Effect.gen(function* () {
      const event = yield* localEvent('push', 'main')
      assert.deepStrictEqual(event.changed, ['src/b.ts'])
    }).pipe(
      Effect.provide(clone({ changed: (range) => Effect.succeed(range === 'HEAD^...HEAD' ? ['src/b.ts'] : []) })),
    ),
  )

  it.effect("a detached HEAD at a candidate's head is that candidate; with no prefix it stays HEAD", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        (yield* localEvent('pull_request', 'main', { candidatePrefix: 'candidate/' })).head,
        'candidate/3',
      )
      assert.strictEqual((yield* localEvent('pull_request', 'main')).head, 'HEAD')
    }).pipe(
      Effect.provide(
        clone({
          branch: Effect.succeed('HEAD'),
          pointingAt: () => Effect.succeed(['refs/remotes/origin/candidate/2', 'refs/remotes/origin/candidate/3']),
        }),
      ),
    ),
  )

  it.effect('what git cannot answer reads as unknown: no repository off GitHub, main for the default branch', () =>
    Effect.gen(function* () {
      const event = yield* localEvent('pull_request', 'main')
      assert.deepStrictEqual([event.head, event.sha, event.repository, event.defaultBranch], ['HEAD', '', null, 'main'])
    }).pipe(
      Effect.provide(
        clone({
          branch: Effect.fail(new GitError({ args: ['rev-parse'], output: 'not a git repository' })),
          verify: () => Effect.succeed(null),
          originUrl: Effect.succeed('https://gitlab.com/acme/app.git'),
          originHead: Effect.succeed(null),
        }),
      ),
    ),
  )
})

describe('changedAgainst', () => {
  it.effect("the files changed against a branch's local ref, its remote copy first; null without one", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* changedAgainst('main'), ['src/a.ts'])
      assert.strictEqual(yield* changedAgainst('nowhere'), null)
    }).pipe(Effect.provide(clone())),
  )
})

describe('base', () => {
  const CANDIDATE = candidateConfigOf({ delivery: { candidate: { prefix: 'candidate/' } } })
  const open = { openPullRequests: () => Effect.succeed([{ number: 40, headRefName: 'candidate/13' }]) }
  const base = (event: EventName, candidate = CANDIDATE) =>
    Effect.flatMap(LocalCommit, (commit) => commit.base(event, candidate))
  // Every ref of origin is fetched; HEAD is elsewhere.
  const fetched = {
    verify: (rev: string) => Effect.succeed(rev === 'HEAD' ? 'c0ffee' : 'abc'),
    current: Effect.succeed('feat/x'),
  }
  const onGitHub = { repository: Effect.succeed('o/r') }

  it.effect('with no candidate, the default branch as the remote’s copy, and GitHub is not asked', () =>
    Effect.gen(function* () {
      for (const event of ['pull_request', 'push'] as const) {
        const { branch, ref, warning } = yield* base(event, null)
        assert.deepStrictEqual([branch, ref, warning], ['main', 'origin/main', null])
      }
    }).pipe(Effect.provide(clone(fetched))),
  )

  it.effect('a branch on the open candidate goes into it, diffed from the fork point; a push still goes to main', () =>
    Effect.gen(function* () {
      const { branch, ref, warning } = yield* base('pull_request')
      assert.deepStrictEqual([branch, ref, warning], ['candidate/13', 'f0f0f0', null])
      assert.strictEqual((yield* base('push')).branch, 'main')
    }).pipe(
      Effect.provide(
        clone(
          { ...fetched, mergeBase: () => Effect.succeed('f0f0f0'), isAncestor: () => Effect.succeed(false) },
          { ...onGitHub, ...open },
        ),
      ),
    ),
  )

  it.effect('the open candidate itself goes into main', () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* base('pull_request')).branch, 'main')
    }).pipe(
      Effect.provide(
        clone({ current: Effect.succeed(''), verify: () => Effect.succeed('c0ffee') }, { ...onGitHub, ...open }),
      ),
    ),
  )

  it.effect('GitHub unreachable: the default branch, with the warning to say', () =>
    Effect.gen(function* () {
      const { branch, warning } = yield* base('pull_request')
      assert.strictEqual(branch, 'main')
      assert.match(warning ?? '', /the open candidate is unknown \(.*offline\)/)
    }).pipe(
      Effect.provide(
        clone(fetched, {
          ...onGitHub,
          openPullRequests: () => Effect.fail(new GhError({ args: ['pr', 'list'], output: 'offline' })),
        }),
      ),
    ),
  )

  it.effect('a base not fetched is a CiFailed that says to fetch', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(base('push', null))
      assert.deepStrictEqual(
        [error._tag, error.message],
        ['CiFailed', 'no origin/main in this clone: run git fetch origin, or give --base'],
      )
    }).pipe(Effect.provide(clone({ verify: () => Effect.succeed(null) }))),
  )
})

describe('the clone', () => {
  it.effect('its root, its changes and its repository; what git refuses is a CiFailed with its message', () =>
    Effect.gen(function* () {
      const commit = yield* LocalCommit
      assert.deepStrictEqual([yield* commit.root, yield* commit.uncommitted], ['/repo', ' M dirty'])
      const error = yield* Effect.flip(commit.repository)
      assert.deepStrictEqual([error._tag, error.message], ['CiFailed', 'git rev-parse failed: not a git repository'])
    }).pipe(
      Effect.provide(
        clone({
          root: Effect.succeed('/repo'),
          status: Effect.succeed(' M dirty'),
          commonDir: Effect.fail(new GitError({ args: ['rev-parse'], output: 'not a git repository' })),
        }),
      ),
    ),
  )
})
