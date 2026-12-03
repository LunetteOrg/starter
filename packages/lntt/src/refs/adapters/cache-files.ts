// RefCacheFiles: the RefCache port as a file in the worktree's git directory
// (<git dir>/lntt-issue-titles.json), through git (platform/git.ts) and Effect's FileSystem. The
// git directory is read once, held to GH_TIMEOUT_MS: outside a repository, or with a git that does
// not answer, there is no cache.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Random from 'effect/Random'
import { Git } from '../../platform/git.ts'
import { CACHE_FILE, GH_TIMEOUT_MS } from '../domain/refs.ts'
import { RefCache } from '../ports/ref-cache.ts'

export const RefCacheFiles = Layer.effect(RefCache)(
  Effect.gen(function* () {
    const git = yield* Git
    const fs = yield* FileSystem.FileSystem
    const file = yield* Effect.cached(
      Effect.timeoutOption(git.gitDir, GH_TIMEOUT_MS).pipe(
        Effect.map((dir) =>
          dir._tag === 'Some' && dir.value.trim() !== '' ? `${dir.value.trim()}/${CACHE_FILE}` : null,
        ),
        Effect.orElseSucceed(() => null),
      ),
    )
    // What the file holds, null when it cannot be read.
    const text = (path: string) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => null))
    return RefCache.of({
      read: Effect.flatMap(file, (path) =>
        path === null ? Effect.succeed(null) : Effect.map(text(path), (t) => ({ text: t })),
      ),
      // Through a temporary file renamed over the cache, so two calls at once never leave a torn
      // file. With no lock, a call that writes between another's read and rename can lose its
      // entries: they are only asked again. A write that fails is ignored the same way, and its
      // temporary file removed.
      write: (merge) =>
        Effect.gen(function* () {
          const path = yield* file
          if (path === null) return
          const temporary = `${path}.${(yield* Random.nextIntBetween(0, 2 ** 31)).toString(36)}.tmp`
          const merged = merge(yield* text(path))
          yield* fs.writeFileString(temporary, merged).pipe(
            Effect.andThen(fs.rename(temporary, path)),
            Effect.catch(() => Effect.ignore(fs.remove(temporary, { force: true }))),
          )
        }),
    })
  }),
)
