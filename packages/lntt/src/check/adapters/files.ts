// ProjectTreeFiles: the ProjectTree port on git, which lists the project's files, and the file
// system, which holds their text.

import * as ByteSize from 'effect/ByteSize'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { Git } from '../../platform/git.ts'
import { BINARY, type Entry, normal, READ_LIMIT, treeOf } from '../domain/tree.ts'
import { CheckFailed, ProjectTree } from '../ports/project-tree.ts'

const failed = (error: { message: string }) => new CheckFailed({ message: error.message })

// The text of a file of the project, null when it is no file.
export const textOf = Effect.fnUntraced(function* (root: string, file: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const abs = path.join(root, file)
  const info = yield* fs.stat(abs).pipe(Effect.option)
  if (info._tag === 'None' || info.value.type !== 'File') return null
  return yield* fs.readFileString(abs)
})

// `files` and `also` read into a tree; one that is not a file (a submodule) stays in the list,
// unread, as does a binary file or one past `limit`.
export const readTree = Effect.fnUntraced(function* (
  root: string,
  files: string[],
  also: string[] = [],
  limit: number = READ_LIMIT,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const entries = new Map<string, Entry>()
  const there = new Set<string>()
  const read = (file: string) =>
    Effect.gen(function* () {
      const abs = path.join(root, file)
      // Only a path that is not there is left out: any other failure fails the read.
      const info = yield* fs
        .stat(abs)
        .pipe(
          Effect.catchTag('PlatformError', (error) =>
            error.reason._tag === 'NotFound' ? Effect.succeed(null) : Effect.fail(error),
          ),
        )
      if (info === null) return
      there.add(normal(file))
      if (info.type !== 'File') return
      const size = Number(ByteSize.toBigInt(info.size))
      const text = size > limit || BINARY.test(file) ? null : yield* fs.readFileString(abs)
      entries.set(normal(file), { text, size })
    })
  yield* Effect.forEach([...new Set([...files, ...also])], read, { concurrency: 16, discard: true })
  return treeOf(
    root,
    files.filter((file) => there.has(normal(file))),
    entries,
  )
})

export const ProjectTreeFiles = Layer.effect(ProjectTree)(
  Effect.gen(function* () {
    const git = yield* Git
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const onFiles = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
      effect.pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.provideService(Path.Path, path))
    return ProjectTree.of({
      list: (root, attrs) =>
        git.listFiles(root, attrs === undefined ? {} : { attrs }).pipe(
          Effect.mapError(
            (error) =>
              new CheckFailed({
                message:
                  attrs === undefined
                    ? `git cannot list the files of ${root}: lntt check reads a git repository`
                    : `git cannot list the files of ${root} with the attributes of ${attrs} (a ref of this repository, read by git 2.40 or later): ${error.output.trim().split('\n')[0]}`,
              }),
          ),
        ),
      read: (root, files, also) => onFiles(readTree(root, files, also)).pipe(Effect.mapError(failed)),
      text: (root, file) => onFiles(textOf(root, file)).pipe(Effect.mapError(failed)),
      exists: (root, file) => fs.exists(path.join(root, file)).pipe(Effect.mapError(failed)),
    })
  }),
)
