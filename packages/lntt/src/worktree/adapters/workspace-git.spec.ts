import { assert, describe, it } from '@effect/vitest'
import * as Clock from 'effect/Clock'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { ChildProcessSpawner } from 'effect/process'
import * as Sink from 'effect/Sink'
import * as Stream from 'effect/Stream'
import * as TestClock from 'effect/testing/TestClock'
import * as TestConsole from 'effect/testing/TestConsole'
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

describe('WorkspaceGitWorktree: the main checkout and a new workspace', () => {
  // git as a spawner that records each call with its directory and says `err` on stderr.
  function started(err: string, code = 0, gitDir = `${MAIN}/.git`) {
    const calls: string[] = []
    const spawner = ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        if (command._tag !== 'StandardCommand') throw new Error('a piped command')
        calls.push(`${[command.command, ...command.args].join(' ')} (in ${command.options.cwd})`)
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.empty,
          stderr: Stream.make(new TextEncoder().encode(err)),
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        })
      }),
    )
    const git = Git.memory({ commonDir: Effect.succeed(`${MAIN}/.git`), gitDir: Effect.succeed(gitDir) })
    const layer = WorkspaceGitWorktree.pipe(
      Layer.provide(
        Layer.mergeAll(
          memoryFileSystem({ dirs: [MAIN] }).layer,
          Path.layer,
          git,
          Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(spawner),
        ),
      ),
    )
    return { calls, layer }
  }

  it.effect('the main checkout is the common directory without its .git, also from a linked worktree', () => {
    return Effect.forEach([`${MAIN}/.git`, `${MAIN}/.git/worktrees/a`], (gitDir) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* (yield* Workspace).main, MAIN, gitDir)
      }).pipe(Effect.provide(started('', 0, gitDir).layer)),
    )
  })

  it.effect('a new workspace: git worktree add on a new branch with no upstream, from the main checkout', () => {
    const w = started('Preparing worktree (new branch)')
    return Effect.gen(function* () {
      yield* (yield* Workspace).start({
        branch: 'feat/78/x',
        base: 'origin/main',
        path: `${MAIN}/.worktrees/feat-78-x`,
      })
      assert.deepStrictEqual(w.calls, [
        `git worktree add --no-track -b feat/78/x ${MAIN}/.worktrees/feat-78-x origin/main (in ${MAIN})`,
      ])
      assert.deepStrictEqual(yield* TestConsole.errorLines, ['Preparing worktree (new branch)'], 'what git said')
    }).pipe(Effect.provide(Layer.mergeAll(w.layer, Layer.fresh(TestConsole.layer))))
  })

  it.effect('a workspace git refuses is a failure with git’s reason', () => {
    const w = started("fatal: a branch named 'feat/78/x' already exists", 128)
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        (yield* Workspace).start({ branch: 'feat/78/x', base: 'origin/main', path: `${MAIN}/.worktrees/feat-78-x` }),
      )
      assert.strictEqual(error.message, "git worktree add: fatal: a branch named 'feat/78/x' already exists")
    }).pipe(Effect.provide(w.layer))
  })
})
