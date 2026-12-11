import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import { memorySpawner, type Said } from '../../testing/spawner.ts'
import { History } from '../ports/history.ts'
import { gitAuthEnv, HistoryGit } from './history-git.ts'

describe('gitAuthEnv', () => {
  it('in Actions with a token: an extra header in the environment, never in the arguments', () => {
    const extra = gitAuthEnv({ GITHUB_ACTIONS: 'true', GH_TOKEN: 'tok' })
    assert.deepStrictEqual(extra, {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from('x-access-token:tok').toString('base64')}`,
    })
  })

  it('from a terminal, or without a token: nothing', () => {
    assert.deepStrictEqual(gitAuthEnv({ GH_TOKEN: 'tok' }), {})
    assert.deepStrictEqual(gitAuthEnv({ GITHUB_ACTIONS: 'true' }), {})
  })
})

// HistoryGit over a git that answers its arguments: what it ran. What it does to a repository is in
// history-git.test.ts, on a real git.
const TEMPORARY = FileSystem.layerNoop({
  makeTempDirectoryScoped: () => Effect.succeed('/tmp/follow'),
  realPath: (path) => Effect.succeed(path),
})
function history(answer: (line: string) => Said, options?: Parameters<typeof HistoryGit>[0]) {
  const git = memorySpawner((_, args) => answer(args.join(' ')))
  const layer = HistoryGit(options).pipe(Layer.provide(Layer.mergeAll(git.layer, TEMPORARY)))
  return { ran: () => git.asked.map((a) => a.args.join(' ')), asked: git.asked, layer }
}

describe('HistoryGit', () => {
  it.effect('brings the branches as they are on origin, with the past a shallow clone lacks', () =>
    Effect.gen(function* () {
      for (const shallow of [true, false]) {
        const h = history((line) => ({ out: line.includes('--is-shallow') ? String(shallow) : '' }))
        yield* Effect.flatMap(History, (it) => it.bring(['main', 'candidate/4'])).pipe(Effect.provide(h.layer))
        assert.strictEqual(
          h.ran()[1],
          `fetch --no-tags ${shallow ? '--unshallow ' : ''}origin +refs/heads/main:refs/remotes/origin/main +refs/heads/candidate/4:refs/remotes/origin/candidate/4`,
        )
      }
    }),
  )

  it.effect('publishes without the hooks, with the environment given, with a lease only when it replaces', () => {
    const h = history(() => ({}), { env: { GIT_CONFIG_COUNT: '1' } })
    return Effect.gen(function* () {
      const it = yield* History
      assert.strictEqual(yield* it.publish({ head: 'new', branch: 'candidate/4', replacing: 'old' }), null)
      yield* it.publish({ head: 'new', branch: 'candidate/4' })
      assert.deepStrictEqual(h.ran(), [
        '-c core.hooksPath=/dev/null push --force-with-lease=refs/heads/candidate/4:old origin new:refs/heads/candidate/4',
        '-c core.hooksPath=/dev/null push origin new:refs/heads/candidate/4',
      ])
      assert.deepStrictEqual(h.asked[0]?.env, { GIT_CONFIG_COUNT: '1' })
    }).pipe(Effect.provide(h.layer))
  })

  it.effect('a refused publication is an answer: the line of git that says why', () => {
    const err = 'To github.com:o/r.git\n ! [rejected] new -> candidate/4 (stale info)\nerror: failed to push some refs'
    const h = history(() => ({ err, code: 1 }))
    return Effect.gen(function* () {
      const refused = yield* (yield* History).publish({ head: 'new', branch: 'candidate/4' })
      assert.strictEqual(refused, '! [rejected] new -> candidate/4 (stale info)')
    }).pipe(Effect.provide(h.layer))
  })

  it.effect('a dry run prints the push and makes none; the rest still runs', () => {
    const lines: string[] = []
    const h = history(() => ({ out: 'sha' }), { dryRun: (line) => void lines.push(line) })
    return Effect.gen(function* () {
      const it = yield* History
      assert.strictEqual(yield* it.publish({ head: 'new', branch: 'candidate/4' }), null)
      assert.strictEqual(yield* it.head, 'sha')
      assert.deepStrictEqual(lines, ['[dry-run] git push origin new:refs/heads/candidate/4'])
      assert.deepStrictEqual(h.ran(), ['rev-parse --verify --quiet HEAD'])
    }).pipe(Effect.provide(h.layer))
  })

  it.effect('no commit yet is no head; a git that fails or cannot start is a failure naming the command', () =>
    Effect.gen(function* () {
      const none = history(() => ({ code: 1 }))
      assert.strictEqual(yield* Effect.flatMap(History, (it) => it.head).pipe(Effect.provide(none.layer)), null)
      const bring = (answer: Said) =>
        Effect.flip(Effect.flatMap(History, (it) => it.bring(['main']))).pipe(
          Effect.provide(history((line) => (line.startsWith('fetch') ? answer : { out: 'false' })).layer),
        )
      assert.strictEqual(
        (yield* bring({ err: 'fatal: no remote', code: 128 })).message,
        'git fetch failed: fatal: no remote',
      )
      assert.match((yield* bring('missing')).message, /^git fetch .* failed: /)
    }),
  )

  it.effect('a rebase that fails with no file in conflict is a failure, not a conflict', () => {
    const h = history((line) =>
      line.includes(' rebase --keep-empty ') ? { err: 'fatal: no identity\n', code: 1 } : {},
    )
    return Effect.gen(function* () {
      const error = yield* Effect.flip((yield* History).replay({ head: 'old', onto: 'base' }))
      assert.strictEqual(error.message, 'git rebase failed: fatal: no identity')
      assert.ok(h.ran().some((line) => line.endsWith('rebase --abort')))
      assert.strictEqual(h.ran().at(-1), 'worktree remove --force /tmp/follow')
    }).pipe(Effect.provide(h.layer))
  })

  it.effect('a worktree, a merge or a commit git refuses is a failure naming the command', () =>
    Effect.gen(function* () {
      const refusing = (command: string) =>
        history((line) => (line.includes(command) ? { err: `fatal: ${command} refused`, code: 128 } : { out: 'tree' }))
          .layer
      const replay = Effect.flatMap(History, (it) => it.replay({ head: 'old', onto: 'base' }))
      const join = Effect.flatMap(History, (it) => it.join({ head: 'old', other: 'base', message: ['m'] }))
      for (const [work, command, what] of [
        [replay, 'worktree add', 'worktree add'],
        [join, 'merge-tree', 'merge-tree'],
        [join, 'commit-tree', 'commit-tree'],
      ] as const) {
        const error = yield* Effect.flip(work).pipe(Effect.provide(refusing(command)))
        assert.strictEqual(error.message, `git ${what} failed: fatal: ${command} refused`)
      }
    }),
  )

  it.effect('files in conflict are answered once each, and a push refused with no word says so', () =>
    Effect.gen(function* () {
      const it = yield* History
      const joined = yield* it.join({ head: 'old', other: 'base', message: ['m'] })
      assert.deepStrictEqual(joined, { files: ['a.txt', 'b.txt'] })
      assert.strictEqual(yield* it.publish({ head: 'new', branch: 'candidate/4' }), 'no message')
    }).pipe(Effect.provide(history(() => ({ out: 'tree\na.txt\na.txt\nb.txt\n', code: 1 })).layer)),
  )
})
