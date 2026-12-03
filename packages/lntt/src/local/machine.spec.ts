import { assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { Git } from '../platform/git.ts'
import { memoryFileSystem } from '../testing/file-system.ts'
import { worktreeSlot } from './machine.ts'

const MAIN = '/repo'
const LINKED = '/work/a'
const SLOTS = `${MAIN}/.git/lunette/ports.json`

// The project at MAIN and its linked worktree at LINKED, git as it answers in `at`, and the files.
function world(at: string, files: Record<string, string> = {}) {
  const fs = memoryFileSystem({ dirs: [MAIN, LINKED, `${MAIN}/.git`] })
  const git = Git.memory({
    root: Effect.succeed(at),
    gitDir: Effect.succeed(at === LINKED ? `${MAIN}/.git/worktrees/a` : `${MAIN}/.git`),
    commonDir: Effect.succeed(`${MAIN}/.git`),
    worktrees: () =>
      Effect.succeed(`worktree ${MAIN}\nHEAD abc\nbranch refs/heads/main\n\nworktree ${LINKED}\nHEAD abc\ndetached\n`),
    originUrl: Effect.succeed(''),
  })
  const slot = Effect.gen(function* () {
    for (const [path, text] of Object.entries(files)) yield* fs.put(path, text)
    return yield* worktreeSlot
  }).pipe(Effect.provide(Layer.mergeAll(fs.layer, Path.layer, git)))
  return { fs, slot }
}

describe('the slot of the worktree git runs in', () => {
  it.effect('the main checkout is slot 0, and writes no file', () =>
    Effect.gen(function* () {
      const w = world(MAIN)
      assert.strictEqual(yield* w.slot, 0)
      assert.strictEqual(w.fs.text(SLOTS), undefined)
    }),
  )

  it.effect('a linked worktree takes the slot of a worktree gone, kept in the common directory', () =>
    Effect.gen(function* () {
      const w = world(LINKED, { [SLOTS]: '{"/work/gone": 1}' })
      assert.strictEqual(yield* w.slot, 1)
      assert.deepStrictEqual(JSON.parse(w.fs.text(SLOTS) as string), { [LINKED]: 1 })
      assert.strictEqual(yield* w.slot, 1, 'stable across calls')
    }),
  )

  it.effect('a slots file that is not a JSON object of slots fails, saying what to do', () =>
    Effect.gen(function* () {
      for (const text of ['nope', 'null', '[1]', '{"/work/a": "one"}']) {
        const failed = yield* Effect.flip(world(LINKED, { [SLOTS]: text }).slot)
        assert.strictEqual(
          failed.message,
          `${SLOTS} is not a JSON object of slots: remove it, and the slots start again`,
          text,
        )
      }
    }),
  )
})
