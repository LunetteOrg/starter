// LockFiles and Pids: what the worktree's lock (../app/lock.ts) needs from the machine, in the
// lock's terms (docs/adr/lntt-architecture.md#ports-in-the-domains-terms): a file created whole or
// not at all, read with the time it was last touched, touched, removed; the processes as the lock
// sees them. The adapters are ../adapters/lock-files.ts (LockFilesFs, PidsNode) and
// ../adapters/memory.ts (LockFilesMemory, PidsMemory, for the specs).

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'
import { type Holder, lockedMessage } from '../domain/holder.ts'

// A lock file that cannot be written or removed: reported by its message.
export class LockFailed extends Data.TaggedError('LockFailed')<{ message: string }> {}

// Another command holds the lock: `holder` is who, null when no holder could be read.
export class LockedError extends Data.TaggedError('LockedError')<{ holder: Holder | null }> {
  get message() {
    return lockedMessage(this.holder)
  }
}

export interface LockFile {
  readonly text: string
  // When the file was last touched, in milliseconds since the epoch.
  readonly touchedAt: number
}

export class LockFiles extends Context.Service<
  LockFiles,
  {
    // Creates the file at `path` holding `text`, complete from its first instant and atomically:
    // of callers racing for one path, one creates it. False when the file is already there.
    readonly create: (path: string, text: string) => Effect.Effect<boolean, LockFailed>
    // The file at `path`; null when there is none or it cannot be read.
    readonly read: (path: string) => Effect.Effect<LockFile | null>
    // Sets when the file was last touched.
    readonly touch: (path: string, at: number) => Effect.Effect<void, LockFailed>
    // Removes the file; one already gone is no failure.
    readonly remove: (path: string) => Effect.Effect<void, LockFailed>
  }
>()('@lntt/lntt/worktree/LockFiles') {}

// The processes of the machine as the lock sees them: its own pid, and whether another is running.
export class Pids extends Context.Service<
  Pids,
  { readonly self: number; readonly visible: (pid: number) => Effect.Effect<boolean> }
>()('@lntt/lntt/worktree/Pids') {}
