// WorkspaceGitWorktree: the Workspace port on git's worktrees, in the WorkingDir
// (platform/git.ts). The main checkout is slot 0; the slots of the linked worktrees are kept in
// `<git common dir>/lunette/ports.json`, by path, shared by every worktree of the repository, and a
// worktree git no longer lists frees its slot at the next write.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import * as Random from 'effect/Random'
import { Git } from '../../platform/git.ts'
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

export const WorkspaceGitWorktree = Layer.effect(Workspace)(
  Effect.gen(function* () {
    const git = yield* Git
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const slot = Effect.gen(function* () {
      const gitDir = yield* git.gitDir
      const common = yield* git.commonDir
      if (gitDir === common) return 0
      const here = yield* git.root
      const live = liveWorktrees(yield* git.worktrees(gitDir))
      const file = path.join(common, ...SLOTS_FILE)
      const text = (yield* fs.exists(file)) ? yield* fs.readFileString(file) : '{}'
      const known = slotsOf(text)
      if (known === null) {
        return yield* new WorkspaceFailed({
          message: `${file} is not a JSON object of slots: remove it, and the slots start again`,
        })
      }
      const { slot, slots } = slotIn(known, live, here)
      // Written whole: a worktree reading the file meanwhile sees the slots before or after.
      yield* fs.makeDirectory(path.dirname(file), { recursive: true })
      const scratch = `${file}.${(yield* Random.next).toString(36).slice(2)}.tmp`
      yield* fs
        .writeFileString(scratch, `${JSON.stringify(slots, null, 2)}\n`)
        .pipe(
          Effect.andThen(fs.rename(scratch, file)),
          Effect.ensuring(fs.remove(scratch, { force: true }).pipe(Effect.ignore)),
        )
      return slot
    }).pipe(Effect.mapError(failed))
    return Workspace.of({ slot })
  }),
)
