import { assert, describe, it } from '@effect/vitest'
import * as Clock from 'effect/Clock'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { ChildProcessSpawner } from 'effect/process'
import * as TestClock from 'effect/testing/TestClock'
import { Git } from '../../platform/git.ts'
import { memoryFileSystem } from '../../testing/file-system.ts'
import { Workspace } from '../ports/workspace.ts'
import { GUARD_MS, liveWorktrees, WorkspaceGitWorktree } from './workspace-git.ts'

// The slots run no process: a spawner that is asked fails the spec.
const noProcess = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
  ChildProcessSpawner.make((command) => Effect.die(`a process was started: ${command._tag}`)),
)

const MAIN = '/repo'
const LINKED = '/work/a'
const SLOTS = `${MAIN}/.git/lunette/ports.json`
const GUARD = `${SLOTS}.lock`

// The project at MAIN and its linked worktree at LINKED, git as it answers in `at`, and the files.
function world(at: string, files: Record<string, string> = {}) {
  const fs = memoryFileSystem({ dirs: [MAIN, LINKED, `${MAIN}/.git`] })
  // How many times git listed the worktrees; `live`, the worktrees it lists, which a spec may add to.
  const listed = { count: 0 }
  const live = [MAIN, LINKED]
  const git = Git.memory({
    root: Effect.succeed(at),
    gitDir: Effect.succeed(at === LINKED ? `${MAIN}/.git/worktrees/a` : `${MAIN}/.git`),
    commonDir: Effect.succeed(`${MAIN}/.git`),
    worktrees: () =>
      Effect.sync(() => {
        listed.count++
        return live.map((path) => `worktree ${path}\nHEAD abc\ndetached\n`).join('\n')
      }),
    originUrl: Effect.succeed(''),
  })
  const slot = Effect.gen(function* () {
    for (const [path, text] of Object.entries(files)) yield* fs.put(path, text)
    return yield* (yield* Workspace).slot
  }).pipe(
    Effect.provide(WorkspaceGitWorktree.pipe(Layer.provide(Layer.mergeAll(fs.layer, Path.layer, git, noProcess)))),
  )
  return { fs, slot, listed, live }
}

describe('WorkspaceGitWorktree: the slot of the worktree git runs in', () => {
  it('the worktrees git lists', () => {
    const porcelain = ['/main', '/a'].map((p) => `worktree ${p}\nHEAD abc\ndetached\n`).join('\n')
    assert.deepStrictEqual([...liveWorktrees(porcelain)], ['/main', '/a'])
  })

  it.effect('the main checkout is slot 0, and writes no file', () =>
    Effect.gen(function* () {
      const w = world(MAIN)
      assert.strictEqual(yield* w.slot, 0)
      assert.strictEqual(w.fs.text(SLOTS), undefined)
    }),
  )

  it.effect('a linked worktree takes the slot of a worktree gone, kept in the common directory, written whole', () =>
    Effect.gen(function* () {
      const w = world(LINKED, { [SLOTS]: '{"/work/gone": 1}' })
      assert.strictEqual(yield* w.slot, 1)
      assert.deepStrictEqual(JSON.parse(w.fs.text(SLOTS) as string), { [LINKED]: 1 })
      assert.deepStrictEqual(
        [...w.fs.files.keys()].filter((path) => path.startsWith(`${MAIN}/.git/lunette/`)),
        [SLOTS],
        'no scratch file or guard left',
      )
      assert.strictEqual(yield* w.slot, 1, 'stable across calls')
    }),
  )

  it.effect('a slots file that is not a JSON object of slots fails, saying what to do', () =>
    Effect.gen(function* () {
      for (const text of ['nope', 'null', '[1]', '{"/work/a": "one"}']) {
        const failed = yield* Effect.flip(world(LINKED, { [SLOTS]: text }).slot)
        assert.strictEqual(failed._tag, 'WorkspaceFailed')
        assert.strictEqual(
          failed.message,
          `${SLOTS} is not a JSON object of slots: remove it, and the slots start again`,
          text,
        )
      }
    }),
  )

  it.effect('waits while another run holds the guard of the slots, reads the worktrees under it, and releases it', () =>
    Effect.gen(function* () {
      const w = world(LINKED)
      yield* w.fs.put(GUARD, '')
      const fiber = yield* Effect.forkChild(w.slot)
      yield* TestClock.adjust(Duration.millis(100))
      assert.strictEqual(w.fs.text(SLOTS), undefined, 'nothing written while the guard is held')
      assert.strictEqual(w.listed.count, 0, 'the worktrees are read once the guard is taken')
      w.fs.files.delete(GUARD)
      yield* TestClock.adjust(Duration.millis(20))
      assert.strictEqual(yield* Fiber.join(fiber), 1)
      assert.strictEqual(w.listed.count, 1, 'read once, under the guard')
      assert.strictEqual(w.fs.files.has(GUARD), false)
    }),
  )

  it.effect('a worktree created and given a slot while this run waits for the guard keeps its slot', () =>
    Effect.gen(function* () {
      const w = world(LINKED)
      yield* w.fs.put(GUARD, '')
      const fiber = yield* Effect.forkChild(w.slot)
      yield* TestClock.adjust(Duration.millis(100))
      // Meanwhile another run creates /work/b and gives it slot 1, then lets the guard go.
      w.live.push('/work/b')
      yield* w.fs.put(SLOTS, '{"/work/b": 1}')
      w.fs.files.delete(GUARD)
      yield* TestClock.adjust(Duration.millis(20))
      assert.strictEqual(yield* Fiber.join(fiber), 2)
      assert.deepStrictEqual(JSON.parse(w.fs.text(SLOTS) as string), { '/work/b': 1, [LINKED]: 2 })
      assert.strictEqual(w.listed.count, 1)
    }),
  )

  it.effect('a guard left by a run that died is removed', () =>
    Effect.gen(function* () {
      const w = world(LINKED)
      const now = yield* Clock.currentTimeMillis
      w.fs.files.set(GUARD, { text: '', mtime: now - GUARD_MS - 1 })
      assert.strictEqual(yield* w.slot, 1)
      assert.strictEqual(w.fs.files.has(GUARD), false)
    }),
  )

  it.effect('the guard is released when the slots cannot be read', () =>
    Effect.gen(function* () {
      const w = world(LINKED, { [SLOTS]: 'nope' })
      yield* Effect.flip(w.slot)
      assert.strictEqual(w.fs.files.has(GUARD), false)
    }),
  )
})
