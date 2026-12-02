// The worktree's slot as the machine holds it, on Effect (docs/adr/effect-in-lntt.md): the
// worktrees through Git, the slots' file in the common directory through the FileSystem. What to
// compute is plain (src/local.ts).

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { liveWorktrees, PORTS, slotIn, slotsOf } from '../local.ts'
import { Git } from '../platform/git.ts'

// A slots' file that cannot be read as slots, with what to do about it.
export class LocalFailed extends Data.TaggedError('LocalFailed')<{ message: string }> {}

// The slot of the worktree Git runs in: 0 in the main checkout; in a linked worktree the one the
// slots' file in the common directory gives it, which the file then keeps.
export const worktreeSlot = Effect.gen(function* () {
  const git = yield* Git
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const gitDir = yield* git.gitDir
  const common = yield* git.commonDir
  if (gitDir === common) return 0
  const here = yield* git.root
  const live = liveWorktrees(yield* git.worktrees(gitDir))
  const file = path.join(common, ...PORTS)
  const text = (yield* fs.exists(file)) ? yield* fs.readFileString(file) : '{}'
  const known = slotsOf(text)
  if (known === null) {
    return yield* new LocalFailed({
      message: `${file} is not a JSON object of slots: remove it, and the slots start again`,
    })
  }
  const { slot, slots } = slotIn(known, live, here)
  yield* fs.makeDirectory(path.dirname(file), { recursive: true })
  yield* fs.writeFileString(file, `${JSON.stringify(slots, null, 2)}\n`)
  return slot
})
