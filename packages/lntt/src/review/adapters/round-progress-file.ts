// The progress of the running command as a file in the worktree's git directory, one JSON event per
// line.

import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Ref from 'effect/Ref'
import { Git } from '../../platform/git.ts'
import { ProgressFailed, RoundProgress } from '../ports/round-progress.ts'

export const RoundProgressFile = Layer.effect(RoundProgress)(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const git = yield* Git
    const at = yield* Effect.cached(Effect.map(git.gitDir, (dir) => `${dir}/lntt-review.progress`))
    const progress = yield* Ref.make<string | null>(null)
    return RoundProgress.of({
      start: Effect.gen(function* () {
        const path = yield* at
        yield* fs.writeFileString(path, '')
        yield* Ref.set(progress, path)
      }).pipe(Effect.catch(() => Ref.set(progress, null))),
      started: Effect.map(Ref.get(progress), (path) => path !== null),
      emit: (event) =>
        Effect.gen(function* () {
          const path = yield* Ref.get(progress)
          if (path === null) return
          const t = yield* Clock.currentTimeMillis
          yield* fs.writeFileString(path, `${JSON.stringify({ t, ...event })}\n`, { flag: 'a' })
        }).pipe(Effect.ignore),
      remove: Effect.gen(function* () {
        const path = yield* at
        if (!(yield* fs.exists(path))) return false
        yield* fs.remove(path)
        return true
      }).pipe(Effect.mapError(({ message }) => new ProgressFailed({ message }))),
    })
  }),
)
