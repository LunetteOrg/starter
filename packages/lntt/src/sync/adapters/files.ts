// The sync area's ports on Effect's FileSystem and Path: ShippedFiles reads the package's folder
// (PackageDir), ProjectFilesFs a project's files by their path from its root. A file that cannot be
// read or written fails as SyncFailed, its message after `error: `.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import { PackageDir } from '../../ports/package-dir.ts'
import type { Folder } from '../domain/skills.ts'
import { ProjectFiles } from '../ports/project-files.ts'
import { Shipped, SyncFailed } from '../ports/shipped.ts'

const failed = (error: PlatformError) => new SyncFailed({ message: `error: ${error.message}` })

// The file system's operations, with what they fail with as SyncFailed.
const files = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  // The text of a file, null when it is no file.
  const readOrNull = (file: string) =>
    Effect.gen(function* () {
      const info = yield* fs.stat(file).pipe(Effect.option)
      if (info._tag === 'None' || info.value.type !== 'File') return null
      return yield* fs.readFileString(file)
    }).pipe(Effect.mapError(failed))
  const isDirectory = (file: string) =>
    fs.stat(file).pipe(
      Effect.map((info) => info.type === 'Directory'),
      Effect.orElseSucceed(() => false),
    )
  return { fs, path, readOrNull, isDirectory }
})

export const ShippedFiles = Layer.effect(Shipped)(
  Effect.gen(function* () {
    const { fs, path, isDirectory } = yield* files
    const skills = Effect.gen(function* () {
      const dir = path.join(yield* PackageDir, 'skills')
      const names: string[] = []
      for (const name of yield* fs.readDirectory(dir).pipe(Effect.mapError(failed))) {
        if (
          (yield* isDirectory(path.join(dir, name))) &&
          (yield* fs.exists(path.join(dir, name, 'SKILL.md')).pipe(Effect.mapError(failed)))
        ) {
          names.push(name)
        }
      }
      return names.sort()
    })
    return Shipped.of({
      skills,
      skill: (name) =>
        Effect.gen(function* () {
          const folder = path.join(yield* PackageDir, 'skills', name)
          const text = yield* fs.readFileString(path.join(folder, 'SKILL.md')).pipe(Effect.mapError(failed))
          return { folder, text }
        }),
      agentsBlock: Effect.flatMap(PackageDir, (dir) =>
        fs.readFileString(path.join(dir, 'agents', 'block.md')).pipe(Effect.mapError(failed)),
      ),
    })
  }),
)

export const ProjectFilesFs = Layer.effect(ProjectFiles)(
  Effect.gen(function* () {
    const { fs, path, readOrNull, isDirectory } = yield* files
    return ProjectFiles.of({
      read: (root, file) => readOrNull(path.join(root, file)),
      write: (root, file, text) =>
        Effect.gen(function* () {
          const at = path.join(root, file)
          yield* fs.makeDirectory(path.dirname(at), { recursive: true })
          yield* fs.writeFileString(at, text)
        }).pipe(Effect.mapError(failed)),
      names: (root, dir) =>
        Effect.gen(function* () {
          const at = path.join(root, dir)
          return (yield* isDirectory(at)) ? yield* fs.readDirectory(at).pipe(Effect.mapError(failed)) : []
        }),
      folder: (root, folder) =>
        Effect.gen(function* () {
          const at = path.join(root, folder)
          const info = yield* fs.stat(at).pipe(Effect.option)
          if (info._tag === 'None') return null
          if (info.value.type !== 'Directory') return { names: [path.basename(at)], skill: null } satisfies Folder
          return {
            names: yield* fs.readDirectory(at).pipe(Effect.mapError(failed)),
            skill: yield* readOrNull(path.join(at, 'SKILL.md')),
          } satisfies Folder
        }),
      holdOnly: (root, dir, file, text) =>
        Effect.gen(function* () {
          const folder = path.join(root, dir)
          yield* fs.makeDirectory(folder, { recursive: true })
          yield* fs.writeFileString(path.join(folder, file), text)
          for (const extra of (yield* fs.readDirectory(folder)).filter((name) => name !== file)) {
            yield* fs.remove(path.join(folder, extra), { recursive: true, force: true })
          }
        }).pipe(Effect.mapError(failed)),
      remove: (root, at) =>
        fs.remove(path.join(root, at), { recursive: true, force: true }).pipe(Effect.mapError(failed)),
    })
  }),
)
