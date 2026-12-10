// HistoryGit against a real git: a bare remote, the candidate/4 and main it publishes, and a clone,
// the runner's checkout. What it runs, without a repository, is in history-git.spec.ts.

import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { git, write } from '../../../test/ci/helpers.ts'
import { FsLive } from '../../platform/fs.ts'
import { SpawnerLive } from '../../platform/process.ts'
import { WorkingDir } from '../../ports/working-dir.ts'
import { History } from '../ports/history.ts'
import { HistoryGit } from './history-git.ts'

// The identity the workflow gives git, for the commits the adapter makes.
const IDENTITY = {
  GIT_AUTHOR_NAME: 'bot',
  GIT_AUTHOR_EMAIL: 'bot@example.com',
  GIT_COMMITTER_NAME: 'bot',
  GIT_COMMITTER_EMAIL: 'bot@example.com',
}

// origin with candidate/4 (the empty opening commit, then a feature) and main, moved by a hotfix
// after the candidate opened; `conflict` makes the hotfix and the feature edit one file. Removed
// with the scope.
const published = Effect.fnUntraced(function* ({ conflict = false, shallow = false } = {}) {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => realpathSync(mkdtempSync(join(tmpdir(), 'lntt-history-')))),
    (made) => Effect.sync(() => rmSync(made, { recursive: true, force: true })),
  )
  const [remote, seed, clone] = [join(dir, 'remote.git'), join(dir, 'seed'), join(dir, 'clone')]
  const commit = (files: Record<string, string>, message: string) => {
    write(seed, files)
    git(seed, 'add', '-A')
    git(seed, 'commit', '-q', '--allow-empty', '-m', message)
    return git(seed, 'rev-parse', 'HEAD')
  }
  git(dir, 'init', '-q', '--bare', '-b', 'main', remote)
  git(dir, 'init', '-q', '-b', 'main', seed)
  commit({ 'a.txt': 'one\n' }, 'init')
  git(seed, 'switch', '-q', '-c', 'candidate/4')
  commit({}, 'chore: open candidate 4')
  const head = commit(conflict ? { 'a.txt': 'feature\n' } : { 'b.txt': 'feature\n' }, 'feat: b')
  git(seed, 'switch', '-q', 'main')
  const onto = commit(conflict ? { 'a.txt': 'hotfix\n' } : { 'c.txt': 'hotfix\n' }, 'fix: hotfix')
  git(seed, 'remote', 'add', 'origin', remote)
  git(seed, 'push', '-q', 'origin', 'main', 'candidate/4')
  // A file:// URL, so a depth is honoured.
  const depth = shallow ? ['--depth', '1'] : []
  git(dir, 'clone', '-q', '--no-checkout', ...depth, `file://${remote}`, clone)
  const layer = HistoryGit({ env: IDENTITY }).pipe(
    Layer.provide(Layer.mergeAll(SpawnerLive, FsLive)),
    Layer.provideMerge(Layer.succeed(WorkingDir)(clone)),
  )
  return {
    remote,
    seed,
    clone,
    head,
    onto,
    commit,
    layer,
    at: () => git(remote, 'rev-parse', 'refs/heads/candidate/4'),
  }
})

// The history of the clone, with both branches brought.
const brought = Effect.gen(function* () {
  const history = yield* History
  yield* history.bring(['main', 'candidate/4'])
  return history
})

const worktrees = (clone: string) => git(clone, 'worktree', 'list').split('\n').length

describe('HistoryGit on a real git', () => {
  it.effect('brings the branches where they are published, a shallow clone with its whole past', () =>
    Effect.gen(function* () {
      const r = yield* published({ shallow: true })
      assert.strictEqual(git(r.clone, 'rev-parse', '--is-shallow-repository'), 'true')
      yield* Effect.gen(function* () {
        const history = yield* History
        assert.strictEqual(yield* history.has(r.head), false)
        yield* history.bring(['main', 'candidate/4'])
        assert.strictEqual(yield* history.published('candidate/4'), r.head)
        assert.deepStrictEqual([yield* history.has(r.head), yield* history.has('f'.repeat(40))], [true, false])
        assert.strictEqual(yield* history.head, r.onto)
        const none = yield* Effect.flip(history.published('candidate/9'))
        assert.match(none.message, /no refs\/remotes\/origin\/candidate\/9 after the fetch/)
      }).pipe(Effect.provide(r.layer))
      assert.strictEqual(git(r.clone, 'rev-parse', '--is-shallow-repository'), 'false')
    }),
  )

  it.effect('replays the commits on the base, the empty one kept, and publishes them in place of the old', () =>
    Effect.gen(function* () {
      const r = yield* published()
      const head = yield* Effect.gen(function* () {
        const history = yield* brought
        const combined = yield* history.replay({ head: r.head, onto: r.onto })
        assert.ok('head' in combined)
        const refused = yield* history.publish({ head: combined.head, branch: 'candidate/4', replacing: r.head })
        assert.strictEqual(refused, null)
        return combined.head
      }).pipe(Effect.provide(r.layer))
      assert.strictEqual(r.at(), head)
      const subjects = git(r.remote, 'log', '--format=%s', `${r.onto}..${head}`).split('\n')
      assert.deepStrictEqual(subjects, ['feat: b', 'chore: open candidate 4'])
      assert.strictEqual(git(r.remote, 'rev-parse', `${head}~2`), r.onto)
      assert.strictEqual(worktrees(r.clone), 1)
    }),
  )

  it.effect('joins the base to the candidate in one commit of both, published with no force', () =>
    Effect.gen(function* () {
      const r = yield* published()
      const head = yield* Effect.gen(function* () {
        const history = yield* brought
        const combined = yield* history.join({ head: r.head, other: r.onto, message: ['Merge main', 'main at x.'] })
        assert.ok('head' in combined)
        assert.strictEqual(yield* history.publish({ head: combined.head, branch: 'candidate/4' }), null)
        return combined.head
      }).pipe(Effect.provide(r.layer))
      assert.strictEqual(git(r.remote, 'rev-list', '--parents', '-n', '1', r.at()), `${head} ${r.head} ${r.onto}`)
      assert.strictEqual(git(r.remote, 'log', '-1', '--format=%B', head), 'Merge main\n\nmain at x.')
      assert.strictEqual(git(r.remote, 'show', `${head}:c.txt`), 'hotfix')
    }),
  )

  it.effect('a conflict is the files in it, and leaves no worktree behind', () =>
    Effect.gen(function* () {
      const r = yield* published({ conflict: true })
      yield* Effect.gen(function* () {
        const history = yield* brought
        assert.deepStrictEqual(yield* history.replay({ head: r.head, onto: r.onto }), { files: ['a.txt'] })
        const joined = yield* history.join({ head: r.head, other: r.onto, message: ['m'] })
        assert.deepStrictEqual(joined, { files: ['a.txt'] })
      }).pipe(Effect.provide(r.layer))
      assert.strictEqual(worktrees(r.clone), 1)
    }),
  )

  it.effect('a branch that moved since it was read is not replaced: the refusal says so', () =>
    Effect.gen(function* () {
      const r = yield* published()
      git(r.seed, 'switch', '-q', 'candidate/4')
      const moved = r.commit({}, 'feat: pushed meanwhile')
      yield* Effect.gen(function* () {
        const history = yield* brought
        git(r.seed, 'push', '-q', 'origin', 'candidate/4')
        const refused = yield* history.publish({ head: r.onto, branch: 'candidate/4', replacing: r.head })
        assert.match(refused ?? '', /stale info|rejected/)
      }).pipe(Effect.provide(r.layer))
      assert.strictEqual(r.at(), moved)
    }),
  )

  it.effect("the clone's hooks run on neither the replay nor the publication", () =>
    Effect.gen(function* () {
      const r = yield* published()
      for (const hook of ['pre-push', 'pre-rebase', 'post-checkout']) {
        write(r.clone, { [`.git/hooks/${hook}`]: '#!/bin/sh\nexit 1\n' })
        chmodSync(join(r.clone, `.git/hooks/${hook}`), 0o755)
      }
      yield* Effect.gen(function* () {
        const history = yield* brought
        const combined = yield* history.replay({ head: r.head, onto: r.onto })
        assert.ok('head' in combined)
        yield* history.publish({ head: combined.head, branch: 'candidate/4', replacing: r.head })
        assert.strictEqual(r.at(), combined.head)
      }).pipe(Effect.provide(r.layer))
    }),
  )
})
