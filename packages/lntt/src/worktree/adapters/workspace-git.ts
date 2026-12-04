// WorkspaceGitWorktree: the Workspace port on git's worktrees, in the WorkingDir
// (platform/git.ts). A new workspace is `git worktree add` on a new branch with no upstream:
// created from the base's origin/ ref, it would otherwise track the base. The main checkout is
// slot 0; the slots of the linked worktrees are kept in
// `<git common dir>/lunette/ports.json`, by path, shared by every worktree of the repository, and a
// worktree git no longer lists frees its slot at the next write. Two worktrees asking at once
// would read the same slots and take the same one: the read and the write hold a guard file
// beside the slots, created exclusively.

import * as Clock from 'effect/Clock'
import * as Console from 'effect/Console'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import type * as PlatformError from 'effect/PlatformError'
import { ChildProcessSpawner } from 'effect/process'
import * as Random from 'effect/Random'
import { Git } from '../../platform/git.ts'
import { run } from '../../platform/process.ts'
import { refusal } from '../domain/agent.ts'
import { slotIn, slotsOf } from '../domain/slots.ts'
import { Workspace, WorkspaceFailed } from '../ports/workspace.ts'

// The slots' file, in the git common directory.
export const SLOTS_FILE = ['lunette', 'ports.json'] as const

// The worktrees `git worktree list --porcelain` names.
export function liveWorktrees(porcelain: string): Set<string> {
  return new Set(
    porcelain
      .split('\n')
      .filter((l) => l.startsWith('worktree '))
      .map((l) => l.slice('worktree '.length)),
  )
}

const failed = (error: { message: string }) => new WorkspaceFailed({ message: error.message })

// A guard older than this was left by a run that died holding it: no run holds it this long.
export const GUARD_MS = 10_000
// How long a run waits for the guard before it gives up.
const GUARD_TRIES = 500
const GUARD_PAUSE = Duration.millis(20)

const alreadyExists = (error: PlatformError.PlatformError) =>
  error.reason._tag === 'AlreadyExists' ? Effect.succeed(false) : Effect.fail(error)

// The guard of the slots file taken, waiting while another run holds it; one left by a dead run
// is removed.
const takeGuard = Effect.fnUntraced(function* (fs: FileSystem.FileSystem, guard: string) {
  for (let attempt = 0; attempt < GUARD_TRIES; attempt++) {
    const taken = yield* fs
      .writeFileString(guard, '', { flag: 'wx' })
      .pipe(Effect.as(true), Effect.catchTag('PlatformError', alreadyExists))
    if (taken) return
    const now = yield* Clock.currentTimeMillis
    const touched = Option.flatMap(yield* fs.stat(guard).pipe(Effect.option), (info) => info.mtime)
    if (Option.isSome(touched) && now - touched.value.getTime() > GUARD_MS)
      yield* fs.remove(guard, { force: true }).pipe(Effect.ignore)
    else yield* Effect.sleep(GUARD_PAUSE)
  }
  return yield* new WorkspaceFailed({ message: `${guard} stayed taken: another lntt env is still taking a slot` })
})

export const WorkspaceGitWorktree = Layer.effect(Workspace)(
  Effect.gen(function* () {
    const git = yield* Git
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const slot = Effect.gen(function* () {
      const gitDir = yield* git.gitDir
      const common = yield* git.commonDir
      if (gitDir === common) return 0
      const here = yield* git.root
      const file = path.join(common, ...SLOTS_FILE)
      const guard = `${file}.lock`
      yield* fs.makeDirectory(path.dirname(file), { recursive: true })
      // The worktrees git lists are read under the guard too: read before it, they could miss
      // one created and given a slot meanwhile, whose slot this write would free.
      const assign = Effect.gen(function* () {
        const live = liveWorktrees(yield* git.worktrees(gitDir))
        const text = (yield* fs.exists(file)) ? yield* fs.readFileString(file) : '{}'
        const known = slotsOf(text)
        if (known === null) {
          return yield* new WorkspaceFailed({
            message: `${file} is not a JSON object of slots: remove it, and the slots start again`,
          })
        }
        const { slot, slots } = slotIn(known, live, here)
        // Written whole, through a scratch file renamed onto it: a run killed while writing leaves
        // the slots as they were.
        const scratch = `${file}.${(yield* Random.next).toString(36).slice(2)}.tmp`
        yield* fs
          .writeFileString(scratch, `${JSON.stringify(slots, null, 2)}\n`)
          .pipe(
            Effect.andThen(fs.rename(scratch, file)),
            Effect.ensuring(fs.remove(scratch, { force: true }).pipe(Effect.ignore)),
          )
        return slot
      })
      return yield* Effect.acquireUseRelease(
        takeGuard(fs, guard),
        () => assign,
        () => fs.remove(guard, { force: true }).pipe(Effect.ignore),
      )
    }).pipe(Effect.mapError(failed))
    const main = git.commonDir.pipe(
      Effect.map((common) => common.replace(/\/\.git$/, '')),
      Effect.mapError(failed),
    )
    return Workspace.of({
      slot,
      main,
      // What git says on stderr reaches the person after a success; a refusal carries it.
      start: ({ branch, base, path: where }) =>
        Effect.gen(function* () {
          const root = yield* main
          const args = ['worktree', 'add', '--no-track', '-b', branch, where, base]
          const { out, err, code } = yield* run('git', args, { cwd: root }).pipe(
            Effect.mapError((error) => new WorkspaceFailed({ message: `git could not start: ${error.message}` })),
          )
          if (code !== 0) return yield* new WorkspaceFailed({ message: refusal('git', args, out, err, code) })
          if (err) yield* Console.error(err)
        }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
      folder: (where) => fs.realPath(where).pipe(Effect.orElseSucceed(() => where)),
    })
  }),
)
