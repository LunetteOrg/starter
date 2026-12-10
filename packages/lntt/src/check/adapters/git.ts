// ChangesGit: the Changes port on git, the lines of the files not yet tracked counted from the file
// system.

import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { Git } from '../../platform/git.ts'
import { addedLinesOf, parseNameStatus } from '../domain/diff.ts'
import { Changes } from '../ports/changes.ts'
import { CheckFailed } from '../ports/project-tree.ts'
import { textOf } from './files.ts'

export const ChangesGit = Layer.effect(Changes)(
  Effect.gen(function* () {
    const git = yield* Git
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const countable = (root: string, file: string) =>
      textOf(root, file).pipe(
        Effect.orElseSucceed(() => null),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      )
    return Changes.of({
      files: (root, base, attrs = base) =>
        git.nameStatus(root, `${base}...HEAD`, attrs).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((status) => (status === null ? null : parseNameStatus(status))),
        ),
      lines: Effect.fnUntraced(function* (root, base, attrs = base) {
        const diff = yield* git.addedFrom(root, base, attrs).pipe(
          Effect.mapError(
            () =>
              new CheckFailed({
                message: `git diff ${base} failed in ${root}: is ${base} a ref of this repository?`,
              }),
          ),
        )
        const untracked = yield* git
          .listFiles(root, { others: true, attrs })
          .pipe(Effect.mapError((error) => new CheckFailed({ message: error.message })))
        const counted: [string, number][] = []
        for (const file of untracked) {
          const text = yield* countable(root, file)
          if (text !== null) counted.push([file, text.split('\n').length])
        }
        return addedLinesOf(diff, counted)
      }),
    })
  }),
)
