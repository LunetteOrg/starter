// LockFilesFs and PidsNode: the lock's ports on the machine. A lock file is created whole by
// linking to it a file that already holds its text, so there is no instant with an empty lock, and
// atomically: a link fails when the target exists. The pids are seen through process.kill.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type * as PlatformError from 'effect/PlatformError'
import { LockFailed, LockFiles, Pids } from '../ports/lock-files.ts'

const failed = (error: PlatformError.PlatformError) => new LockFailed({ message: error.message })

const alreadyExists = (error: PlatformError.PlatformError) =>
  error.reason._tag === 'AlreadyExists' ? Effect.succeed(false) : Effect.fail(error)

export const LockFilesFs = Layer.effect(LockFiles)(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return LockFiles.of({
      create: (path, text) => {
        // The file linked to the lock. A run killed between writing and removing it leaves a few
        // bytes beside the lock, overwritten when its pid comes back; nothing reads it.
        const own = `${path}.${process.pid}`
        return fs
          .writeFileString(own, text)
          .pipe(
            Effect.andThen(fs.link(own, path).pipe(Effect.as(true), Effect.catchTag('PlatformError', alreadyExists))),
            Effect.ensuring(fs.remove(own, { force: true }).pipe(Effect.ignore)),
            Effect.mapError(failed),
          )
      },
      read: (path) =>
        Effect.all([fs.readFileString(path), fs.stat(path)]).pipe(
          Effect.map(([text, info]) => ({
            text,
            touchedAt: Option.match(info.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
          })),
          Effect.orElseSucceed(() => null),
        ),
      // A Date: Node's fs.utimes reads a number as seconds.
      touch: (path, at) => fs.utimes(path, new Date(at), new Date(at)).pipe(Effect.mapError(failed)),
      remove: (path) => fs.remove(path, { force: true }).pipe(Effect.mapError(failed)),
    })
  }),
)

// ESRCH is a pid that is gone; EPERM is a process of another user, which is running.
const visible = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export const PidsNode = Layer.succeed(Pids)(
  Pids.of({ self: process.pid, visible: (pid) => Effect.sync(() => visible(pid)) }),
)
