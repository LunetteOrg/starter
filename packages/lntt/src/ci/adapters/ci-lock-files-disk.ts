// CiLockFilesDisk: the CiLockFiles port on the file system. A whole file is written under a name of
// this process's own, then linked or renamed to its path.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import type * as PlatformError from 'effect/PlatformError'
import { failureReason, temporaryName } from '../domain/lock.ts'
import { CiLockFiles, CiLockFilesFailed } from '../ports/ci-lock-files.ts'
import { CiProcesses } from '../ports/ci-processes.ts'

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/'))) || '/'

const failed = (error: PlatformError.PlatformError) => new CiLockFilesFailed({ message: failureReason(error) })

// Whether a write that refuses an existing file made it.
const made = (write: Effect.Effect<void, PlatformError.PlatformError>) =>
  write.pipe(
    Effect.as(true),
    Effect.catchTag('PlatformError', (error) =>
      error.reason._tag === 'AlreadyExists' ? Effect.succeed(false) : Effect.fail(failed(error)),
    ),
  )

// `options.dir`: the folder of the locks; `options.poll`: how often a waiter looks, when set.
export const CiLockFilesDisk = (options: { dir: string; poll?: number | undefined }) =>
  Layer.effect(CiLockFiles)(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const { self } = yield* CiProcesses
      const temporary = (path: string) => Effect.sync(() => temporaryName(path, self, crypto.randomUUID()))
      const discard = (path: string) => fs.remove(path, { force: true }).pipe(Effect.ignore)
      const read = (path: string) =>
        fs.readFileString(path).pipe(
          Effect.map((text): string | null => text),
          Effect.catchTag('PlatformError', (error) =>
            error.reason._tag === 'NotFound' ? Effect.succeed(null) : Effect.fail(failed(error)),
          ),
        )
      const modified = (path: string) =>
        fs.stat(path).pipe(
          Effect.map((info) => Option.getOrNull(Option.map(info.mtime, (at) => at.getTime()))),
          Effect.orElseSucceed(() => null),
        )
      return CiLockFiles.of({
        dir: options.dir,
        poll: options.poll,
        prepare: (path) => fs.makeDirectory(parentOf(path), { recursive: true }).pipe(Effect.mapError(failed)),
        read,
        modified,
        claim: (path, text) => made(fs.writeFileString(path, text, { flag: 'wx' })),
        publish: Effect.fnUntraced(function* (path, text) {
          const aside = yield* temporary(path)
          return yield* fs
            .writeFileString(aside, text)
            .pipe(Effect.mapError(failed), Effect.andThen(made(fs.link(aside, path))), Effect.ensuring(discard(aside)))
        }),
        replace: Effect.fnUntraced(function* (path, text) {
          const aside = yield* temporary(path)
          yield* fs
            .writeFileString(aside, text)
            .pipe(Effect.andThen(fs.rename(aside, path)), Effect.mapError(failed), Effect.ensuring(discard(aside)))
        }),
        remove: (path) => fs.remove(path, { force: true }).pipe(Effect.mapError(failed)),
        removeIf: Effect.fnUntraced(function* (path, stale) {
          const aside = yield* temporary(path)
          const moved = yield* fs.rename(path, aside).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          )
          if (!moved) return false
          return yield* Effect.gen(function* () {
            const text = yield* read(aside).pipe(Effect.orElseSucceed(() => null))
            const gone = yield* stale({ text, modified: yield* modified(aside) })
            if (!gone) yield* fs.link(aside, path).pipe(Effect.ignore)
            return gone
          }).pipe(Effect.ensuring(discard(aside)))
        }),
      })
    }),
  )
