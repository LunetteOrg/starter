// The CiLockFiles port: the files the ci:local lock is made of, which the runs of the machine
// share.

import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import type * as Effect from 'effect/Effect'

// A lock file that cannot be read or written, with the reason in one line.
export class CiLockFilesFailed extends Data.TaggedError('CiLockFilesFailed')<{ message: string }> {}

// The ci:local lock could not be taken, whichever file failed: one line, naming the lock and --no-lock.
export class CiLockError extends Data.TaggedError('CiLockError')<{ message: string }> {}

export class CiLockFiles extends Context.Service<
  CiLockFiles,
  {
    // The folder the locks are in.
    readonly dir: string
    // How often a waiter looks at a held lock, when set; else the rules' own interval.
    readonly poll: number | undefined
    // Makes the folder of `path`.
    readonly prepare: (path: string) => Effect.Effect<void, CiLockFilesFailed>
    // A file's text, null when there is none.
    readonly read: (path: string) => Effect.Effect<string | null, CiLockFilesFailed>
    // When a file was last written, null when it cannot be told.
    readonly modified: (path: string) => Effect.Effect<number | null>
    // Creates a file that is not there yet, empty until `text` is written; false when it is there.
    readonly claim: (path: string, text: string) => Effect.Effect<boolean, CiLockFilesFailed>
    // Writes a file that is not there yet, whole from the start; false when it is there.
    readonly publish: (path: string, text: string) => Effect.Effect<boolean, CiLockFilesFailed>
    // Writes a file over the one there.
    readonly replace: (path: string, text: string) => Effect.Effect<void, CiLockFilesFailed>
    readonly remove: (path: string) => Effect.Effect<void, CiLockFilesFailed>
    // Takes a file out of its path and judges it aside: a stale one is gone, any other is put back
    // if its path is still free. Whether it was stale; false when there was no file to take. Of two
    // runs that take the same file, one gets it.
    readonly removeIf: (
      path: string,
      stale: (aside: { text: string | null; modified: number | null }) => Effect.Effect<boolean>,
    ) => Effect.Effect<boolean, CiLockFilesFailed>
  }
>()('@lntt/lntt/ci/CiLockFiles') {}
