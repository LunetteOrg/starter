// The project's configuration on the file system: ProjectConfig over Effect's FileSystem and
// Path. The file is found from the WorkingDir, read on each call, up to the nearest directory
// holding `.agents/config.*`, and its configuration read once per directory. The plain logic
// (../domain/project.ts, ../domain/files.ts) throws what is wrong; here it is a ConfigInvalid, and
// a file that cannot be read too, with its message.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { WorkingDir } from '../../ports/working-dir.ts'
import { ancestors, candidates, type Located, pick } from '../domain/files.ts'
import { CONFIG_DIR, CONFIG_NAME, editConfig, noConfig, readConfig } from '../domain/project.ts'
import { type ConfigFile, ConfigInvalid, NoConfig, ProjectConfig, plain } from '../ports/project-config.ts'

// The one of `<dir>/<name>.jsonc` and `<dir>/<name>.yml` that exists. A path that cannot be
// looked at (a directory that cannot be searched, a file where a directory would be) holds no
// file: the walk goes on up.
export const locateIn = Effect.fnUntraced(function* (dir: string, name: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const found = yield* Effect.filter(candidates(dir, name, path.join), (file) =>
    fs.exists(file.path).pipe(Effect.orElseSucceed(() => false)),
  )
  return yield* plain(() => pick(found))
})

// A file's text; one that cannot be read is a ConfigInvalid with the file system's message.
export const readText = (file: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(file)).pipe(
    Effect.mapError((error) => new ConfigInvalid({ message: error.message })),
  )

export const ProjectConfigFiles = Layer.effect(ProjectConfig)(
  Effect.gen(function* () {
    // The file system and Path alone: the WorkingDir stays the caller's, read on each call.
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const withFiles = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.provideService(Path.Path, path))
    // The configuration read, by the directory it was looked for from.
    const read = new Map<string, Effect.Effect<ConfigFile, NoConfig | ConfigInvalid>>()

    // Where the WorkingDir is, as an absolute path: the walk up needs one.
    const here = Effect.gen(function* () {
      return path.resolve(yield* WorkingDir)
    })

    const locate = Effect.gen(function* () {
      const cwd = yield* here
      for (const dir of ancestors(cwd, path.dirname)) {
        const found: Located | undefined = yield* locateIn(path.join(dir, CONFIG_DIR), CONFIG_NAME)
        if (found) return found
      }
      return yield* new NoConfig({ message: noConfig(cwd).message })
    }).pipe(withFiles)

    const load = Effect.gen(function* () {
      const located = yield* locate
      const text = yield* readText(located.path)
      const data = yield* plain(() => readConfig(text, located))
      return { ...located, data } satisfies ConfigFile
    }).pipe(withFiles)

    const file = Effect.gen(function* () {
      const cwd = yield* here
      const cached = read.get(cwd) ?? (yield* Effect.cached(load))
      read.set(cwd, cached)
      return yield* cached
    })

    return ProjectConfig.of({
      file,
      locate,
      data: Effect.map(file, (found) => found.data).pipe(Effect.catchTag('NoConfig', () => Effect.succeed({}))),
      set: (key, value) =>
        Effect.gen(function* () {
          const located = yield* locate
          const text = yield* readText(located.path)
          const next = yield* plain(() => editConfig(text, located, key, value))
          yield* fs
            .writeFileString(located.path, next)
            .pipe(Effect.mapError((error) => new ConfigInvalid({ message: error.message })))
          read.clear()
        }).pipe(withFiles),
    })
  }),
)
